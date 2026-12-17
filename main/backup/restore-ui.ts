import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { RestoreHeaderView, RestorePackagePreview, RestoreRunInput, RestoreRunOutcome } from '../../shared/backup-restore'
import { inspectBackupPackage } from './package'
import { MAX_BACKUP_DATABASE_BYTES, MAX_BACKUP_PACKAGE_BYTES } from './package'
import { restoreEncryptedBackupToDirectory } from './restore'
import { parseRecoveryCode } from '../crypto/recovery'
import { readRegularFileLimited } from './safe-file'

export const MAX_RESTORE_PACKAGE_BYTES = MAX_BACKUP_PACKAGE_BYTES
export const MAX_RESTORE_TABLES = 64
export const RESTORE_SELECTION_TTL_MS = 15 * 60 * 1000
const MIN_BACKUP_AT = Date.UTC(2000, 0, 1)

interface RestoreSelection {
  token: string
  ownerId: number
  packagePath: string
  preview: RestorePackagePreview
  parentDir: string | null
  expiresAt: number
  running: boolean
}

export class RestoreSelectionStore {
  private readonly records = new Map<string, RestoreSelection>()

  create(ownerId: number, packagePath: string, now = Date.now()): RestorePackagePreview {
    const preview = previewRestorePackage(packagePath)
    this.clearOwner(ownerId)
    const token = randomUUID()
    const selected = { ...preview, selectionToken: token }
    this.records.set(token, { token, ownerId, packagePath: resolve(packagePath), preview: selected, parentDir: null, expiresAt: now + RESTORE_SELECTION_TTL_MS, running: false })
    return selected
  }

  selectParent(ownerId: number, token: string, parentDir: string, now = Date.now()): string {
    const selection = this.require(ownerId, token, now)
    const parent = resolve(parentDir)
    if (!existsSync(parent) || !statSync(parent).isDirectory()) throw new Error('恢复目标的父目录不存在。')
    selection.parentDir = parent
    selection.expiresAt = now + RESTORE_SELECTION_TTL_MS
    return parent
  }

  claim(ownerId: number, token: string, now = Date.now()): RestoreSelection {
    const selection = this.require(ownerId, token, now)
    if (selection.running) throw new Error('这次恢复正在执行，请等待完成。')
    if (!selection.parentDir) throw new Error('请先通过目录选择器选择恢复位置。')
    selection.running = true
    return selection
  }

  release(ownerId: number, token: string): void {
    const selection = this.records.get(token)
    if (selection?.ownerId === ownerId) selection.running = false
  }

  complete(ownerId: number, token: string): void {
    const selection = this.records.get(token)
    if (selection?.ownerId === ownerId) this.records.delete(token)
  }

  clearOwner(ownerId: number): void {
    for (const [token, selection] of this.records) if (selection.ownerId === ownerId) this.records.delete(token)
  }

  private require(ownerId: number, token: string, now: number): RestoreSelection {
    const selection = this.records.get(token)
    if (!selection || selection.ownerId !== ownerId) throw new Error('恢复选择已失效，请重新选择备份包。')
    if (selection.expiresAt < now) {
      this.records.delete(token)
      throw new Error('恢复选择已过期，请重新选择备份包。')
    }
    return selection
  }
}

export function previewRestorePackage(packagePath: string): Omit<RestorePackagePreview, 'selectionToken'> {
  const resolved = resolve(packagePath)
  if (!existsSync(resolved) || !statSync(resolved).isFile()) throw new Error('选择的备份包不存在。')
  if (!resolved.toLowerCase().endsWith('.sbbak')) throw new Error('请选择 .sbbak 加密备份包。')
  const size = statSync(resolved).size
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_RESTORE_PACKAGE_BYTES) throw new Error('备份包大小异常或超过 512 MB，拒绝读取。')
  let inspected: unknown
  try {
    inspected = inspectBackupPackage(readRegularFileLimited(resolved, { maxBytes: MAX_RESTORE_PACKAGE_BYTES, label: '备份包' }).toString('utf8')) as unknown
  } catch {
    throw new Error('备份包格式不正确，无法读取摘要。')
  }
  const header = validateRestoreHeader(inspected)
  return { fileName: basename(resolved), header }
}

export function validateRestoreHeader(inspected: unknown, now = Date.now()): RestoreHeaderView {
  if (!isRecord(inspected) || typeof inspected.needsRecovery !== 'boolean' || !isRecord(inspected.header)) throw new Error('备份包头格式不正确。')
  const header = inspected.header
  if (!Number.isSafeInteger(header.at) || Number(header.at) < MIN_BACKUP_AT || Number(header.at) > now + 86_400_000) throw new Error('备份包头的时间不合理。')
  if (typeof header.appVersion !== 'string' || header.appVersion.length < 1 || header.appVersion.length > 64) throw new Error('备份包头的应用版本不正确。')
  if (!Number.isSafeInteger(header.schemaVersion) || Number(header.schemaVersion) < 1 || Number(header.schemaVersion) > 10_000) throw new Error('备份包头的 schema 版本不正确。')
  if (!Number.isSafeInteger(header.databaseBytes) || Number(header.databaseBytes) < 1 || Number(header.databaseBytes) > MAX_BACKUP_DATABASE_BYTES) throw new Error('备份包头的数据库大小不合理。')
  const attachmentCount = header.attachmentCount === undefined ? 0 : Number(header.attachmentCount)
  const attachmentBytes = header.attachmentBytes === undefined ? 0 : Number(header.attachmentBytes)
  if (!Number.isSafeInteger(attachmentCount) || attachmentCount < 0 || attachmentCount > 4096) throw new Error('备份包头的附件数量不合理。')
  if (!Number.isSafeInteger(attachmentBytes) || attachmentBytes < 0 || attachmentBytes > 96 * 1024 * 1024) throw new Error('备份包头的附件大小不合理。')
  if ((attachmentCount === 0) !== (attachmentBytes === 0)) throw new Error('备份包头的附件统计不一致。')
  if (typeof header.hasVaultMeta !== 'boolean') throw new Error('备份包头的保险库标记不正确。')
  if (!Array.isArray(header.counts) || header.counts.length < 1 || header.counts.length > MAX_RESTORE_TABLES) throw new Error('备份包头的逐表计数数量不正确。')
  const names = new Set<string>()
  const counts = header.counts.map((item) => {
    if (!isRecord(item) || typeof item.table !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(item.table)) throw new Error('备份包头包含非法表名。')
    if (names.has(item.table)) throw new Error('备份包头包含重复表名。')
    if (!Number.isSafeInteger(item.count) || Number(item.count) < 0) throw new Error('备份包头包含非法记录数。')
    names.add(item.table)
    return { table: item.table, count: Number(item.count) }
  })
  if (!Array.isArray(header.keySlots) || header.keySlots.length < 1 || header.keySlots.length > 2) throw new Error('备份包头的钥匙类型不正确。')
  const keySlots = header.keySlots.map((slot) => {
    if (slot !== 'password' && slot !== 'recovery') throw new Error('备份包头包含未知钥匙类型。')
    return slot
  })
  if (new Set(keySlots).size !== keySlots.length) throw new Error('备份包头包含重复钥匙类型。')
  return { at: Number(header.at), appVersion: header.appVersion, schemaVersion: Number(header.schemaVersion), counts, hasVaultMeta: header.hasVaultMeta, keySlots, databaseBytes: Number(header.databaseBytes), attachmentCount, attachmentBytes }
}

export function resolveNewRestoreTarget(parentDir: string, targetName: string): string {
  const parent = resolve(parentDir)
  const name = targetName.trim()
  if (!existsSync(parent) || !statSync(parent).isDirectory()) throw new Error('恢复目标的父目录不存在。')
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) throw new Error('恢复目录名不能为空，也不能包含路径分隔符。')
  const target = join(parent, name)
  if (existsSync(target)) throw new Error('恢复目标已经存在，请换一个新目录名。')
  return target
}

export async function runRestoreSelection(store: RestoreSelectionStore, ownerId: number, input: RestoreRunInput): Promise<RestoreRunOutcome> {
  let claimed: RestoreSelection | null = null
  let succeeded = false
  try {
    if (!input || typeof input.selectionToken !== 'string' || typeof input.targetName !== 'string' || !isRecord(input.key) || (input.key.kind !== 'password' && input.key.kind !== 'recovery') || typeof input.key.value !== 'string') throw new Error('恢复请求格式不正确。')
    claimed = store.claim(ownerId, input.selectionToken)
    if (!claimed.preview.header.keySlots.includes(input.key.kind)) throw new Error('这个备份包不支持所选恢复方式。')
    const key = normalizeRestoreKey(input.key)
    const targetDir = resolveNewRestoreTarget(claimed.parentDir!, input.targetName)
    const result = await restoreEncryptedBackupToDirectory({ packagePath: claimed.packagePath, targetDir, key })
    if (!existsSync(result.completionMarkerPath)) throw new Error('恢复没有生成完成标记，不能视为成功。')
    succeeded = true
    return { ok: true, ...result, header: validateRestoreHeader({ header: result.header, needsRecovery: false }) }
  } catch (error) {
    const message = error instanceof Error ? error.message : '隔离恢复失败。'
    const invalid = /格式不正确|不能为空|分隔符|父目录不存在|至少 8 位|已失效|已过期|请先通过|不支持所选|恢复码格式/.test(message)
    const attachmentFailure = /附件|指纹|哈希|大小异常|超过.*上限|超过.*MB/.test(message)
    const hint = attachmentFailure
      ? '当前记忆库没有被替换；请检查原备份包是否完整，或在源设备修复缺失、损坏或超限的附件后重新备份，再选全新目录重试。'
      : '当前记忆库没有被替换；请核对恢复凭据、包文件和全新目标目录后重试。'
    return { ok: false, code: invalid ? 'INVALID_INPUT' : 'RESTORE_FAILED', message, hint }
  } finally {
    if (claimed) succeeded ? store.complete(ownerId, claimed.token) : store.release(ownerId, claimed.token)
  }
}

function normalizeRestoreKey(input: RestoreRunInput['key']): { kind: 'password'; password: string } | { kind: 'recovery'; recoveryText: string } {
  const value = input.value.trim()
  if (input.kind === 'password') {
    if (value.length < 8) throw new Error('备份密码至少 8 位。')
    return { kind: 'password', password: value }
  }
  try {
    return { kind: 'recovery', recoveryText: parseRecoveryCode(value).words.join(' ') }
  } catch {
    throw new Error('恢复码格式或校验不正确，请逐词核对原稿。')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
