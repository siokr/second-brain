import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Database } from '../db/database'
import { contentPath } from '../storage/content-store'
import { dirname } from 'node:path'
import { readRegularFileLimited } from './safe-file'

export const MAX_BACKUP_ATTACHMENT_BYTES = 32 * 1024 * 1024
export const MAX_BACKUP_ATTACHMENTS_BYTES = 96 * 1024 * 1024
export const MAX_BACKUP_ATTACHMENT_COUNT = 4096
const SHA256 = /^[0-9a-f]{64}$/

export interface BackupAttachmentPayload {
  sha256: string
  size: number
  mime: string | null
  data: string
}
export interface BackupAttachmentSource extends Omit<BackupAttachmentPayload, 'data'> { data: Buffer }

interface AttachmentRow { sha256: string; size: number; mime: string | null }

/** Collect only live attachment rows whose owning entry is also live. */
export function collectBackupAttachments(db: Database, root: string | null | undefined): BackupAttachmentSource[] {
  const rows = db.prepare(`
    SELECT a.sha256, a.size, a.mime
    FROM attachment a JOIN entry e ON e.id = a.entry_id
    WHERE a.deleted_at IS NULL AND e.deleted_at IS NULL
    ORDER BY a.sha256
  `).all<AttachmentRow>()
  if (rows.length === 0) return []
  if (!root) throw new Error('数据库存在附件记录，但附件存储目录不可用')

  const unique = new Map<string, AttachmentRow>()
  for (const row of rows) {
    assertSha(row.sha256)
    assertSize(row.size)
    const prior = unique.get(row.sha256)
    if (prior && prior.size !== row.size) throw new Error(`同一附件指纹存在冲突大小：${row.sha256}`)
    if (!prior) unique.set(row.sha256, row)
  }
  if (unique.size > MAX_BACKUP_ATTACHMENT_COUNT) throw new Error(`附件数量超过上限 ${MAX_BACKUP_ATTACHMENT_COUNT}`)

  let total = 0
  const payloads: BackupAttachmentSource[] = []
  for (const row of unique.values()) {
    const path = contentPath(root, row.sha256)
    const bytes = readRegularFileLimited(path, { root, maxBytes: MAX_BACKUP_ATTACHMENT_BYTES, label: `附件 ${row.sha256}` })
    if (bytes.length !== row.size) throw new Error(`附件声明大小与文件不一致：${row.sha256}`)
    assertSize(bytes.length)
    total += bytes.length
    if (total > MAX_BACKUP_ATTACHMENTS_BYTES) throw new Error(`附件总量超过上限 ${MAX_BACKUP_ATTACHMENTS_BYTES} 字节`)
    if (hash(bytes) !== row.sha256) throw new Error(`附件内容与指纹不一致：${row.sha256}`)
    payloads.push({ sha256: row.sha256, size: row.size, mime: safeMime(row.mime), data: bytes })
  }
  return payloads
}

export function validateBackupAttachments(value: unknown, expectedCount?: number, expectedBytes?: number): BackupAttachmentPayload[] {
  if (!Array.isArray(value)) throw new Error('备份附件清单格式不正确')
  /* Legacy sbbak:1 stored only sha/size manifests and no bodies. */
  if (expectedCount === undefined && expectedBytes === undefined) {
    if (value.some((item) => isRecord(item) && typeof item.data === 'string')) throw new Error('旧版包头不能声明附件体')
    return []
  }
  if (!Number.isSafeInteger(expectedCount) || !Number.isSafeInteger(expectedBytes) || expectedCount! < 0 || expectedBytes! < 0) {
    throw new Error('备份包头的附件统计不正确')
  }
  assertBackupAttachmentTotals(expectedCount!, expectedBytes!)
  if (value.length !== expectedCount) throw new Error('备份附件数量与包头不一致')

  let total = 0
  const seen = new Set<string>()
  const out = value.map((item) => {
    if (!isRecord(item) || typeof item.sha256 !== 'string' || typeof item.data !== 'string') throw new Error('备份附件格式不正确')
    assertSha(item.sha256)
    if (seen.has(item.sha256)) throw new Error(`备份包含重复附件指纹：${item.sha256}`)
    if (!Number.isSafeInteger(item.size)) throw new Error('备份附件大小不正确')
    assertSize(Number(item.size))
    if (item.mime !== null && (typeof item.mime !== 'string' || item.mime.length > 255)) throw new Error('备份附件 MIME 不正确')
    const decodedBytes = Buffer.byteLength(item.data, 'base64')
    if (decodedBytes !== Number(item.size)) throw new Error(`备份附件字节数不一致：${item.sha256}`)
    const bytes = Buffer.from(item.data, 'base64')
    if (hash(bytes) !== item.sha256) throw new Error(`备份附件哈希不一致：${item.sha256}`)
    total += bytes.length
    if (total > MAX_BACKUP_ATTACHMENTS_BYTES) throw new Error('备份附件总量超过安全上限')
    seen.add(item.sha256)
    return { sha256: item.sha256, size: Number(item.size), mime: item.mime as string | null, data: item.data }
  })
  if (total !== expectedBytes) throw new Error('备份附件总字节与包头不一致')
  return out
}

export function encodeBackupAttachmentSources(items: BackupAttachmentSource[]): BackupAttachmentPayload[] {
  assertBackupAttachmentTotals(items.length, items.reduce((sum, item) => sum + item.size, 0))
  let total = 0
  const seen = new Set<string>()
  return items.map((item) => {
    assertSha(item.sha256)
    assertSize(item.size)
    if (seen.has(item.sha256)) throw new Error(`备份包含重复附件指纹：${item.sha256}`)
    if (!Buffer.isBuffer(item.data) || item.data.length !== item.size) throw new Error(`备份附件字节数不一致：${item.sha256}`)
    if (hash(item.data) !== item.sha256) throw new Error(`备份附件哈希不一致：${item.sha256}`)
    safeMime(item.mime)
    total += item.size
    if (total > MAX_BACKUP_ATTACHMENTS_BYTES) throw new Error('备份附件总量超过安全上限')
    seen.add(item.sha256)
    return { ...item, data: item.data.toString('base64') }
  })
}

export function assertBackupAttachmentTotals(count: number, bytes: number): void {
  if (!Number.isSafeInteger(count) || count < 0 || count > MAX_BACKUP_ATTACHMENT_COUNT ||
      !Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_BACKUP_ATTACHMENTS_BYTES) {
    throw new Error('备份附件超过安全上限')
  }
}

export function attachmentStats(items: { size: number }[]): { count: number; bytes: number } {
  return { count: items.length, bytes: items.reduce((sum, item) => sum + item.size, 0) }
}

export function materializeBackupAttachments(root: string, items: BackupAttachmentPayload[]): void {
  for (const item of items) {
    assertSha(item.sha256)
    const dir = dirname(contentPath(root, item.sha256))
    mkdirSync(dir, { recursive: true })
    const path = contentPath(root, item.sha256)
    if (existsSync(path)) throw new Error(`附件目标意外存在：${item.sha256}`)
    const bytes = Buffer.from(item.data, 'base64')
    if (bytes.length !== item.size || hash(bytes) !== item.sha256) throw new Error(`附件发布前校验失败：${item.sha256}`)
    writeFileSync(path, bytes, { flag: 'wx' })
    const written = readFileSync(path)
    if (written.length !== item.size || hash(written) !== item.sha256) throw new Error(`附件落盘复核失败：${item.sha256}`)
  }
}

export function validateDatabaseAttachmentManifest(db: Database, payloads: { sha256: string; size: number }[]): void {
  const rows = db.prepare(`
    SELECT a.sha256, a.size FROM attachment a JOIN entry e ON e.id = a.entry_id
    WHERE a.deleted_at IS NULL AND e.deleted_at IS NULL
  `).all<{ sha256: string; size: number }>()
  const expected = new Map(payloads.map((item) => [item.sha256, item.size]))
  const actual = new Map<string, number>()
  for (const row of rows) {
    const prior = actual.get(row.sha256)
    if (prior !== undefined && prior !== row.size) throw new Error(`数据库附件记录大小冲突：${row.sha256}`)
    actual.set(row.sha256, row.size)
  }
  if (actual.size !== expected.size || [...actual].some(([sha, size]) => expected.get(sha) !== size)) {
    throw new Error('数据库附件记录与备份附件体不一致')
  }
}

function assertSha(value: string): void {
  if (!SHA256.test(value)) throw new Error('附件指纹不合法')
}

function assertSize(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_BACKUP_ATTACHMENT_BYTES) throw new Error(`附件大小超过上限：${value}`)
}

function safeMime(value: string | null): string | null {
  if (value === null) return null
  if (value.length > 255) throw new Error('附件 MIME 过长')
  return value
}

function hash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
