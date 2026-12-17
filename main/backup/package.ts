/**
 * 加密备份包（S10）。
 *
 * ## 和 S9 的 `.vault` 导出包有什么不同
 *
 * | | `.vault` 导出包 | 加密备份包 |
 * |---|---|---|
 * | 内容 | 导出数据（可能不完整） | **完整库 + vault.json** |
 * | 目的 | 搬走 / 给别人 | **灾难恢复** |
 * | 能否还原成可用的库 | 不能（只是数据） | 能 |
 *
 * 关键差别是**带 vault.json**：没有它，即使有完整的 .db，加密分支的内容
 * 也永远解不开——包裹块（wrappedByPassword / wrappedByRecovery）在 vault.json 里。
 * 这正是 D31 记录的缺口：S8.0 的备份只含 .db。
 *
 * ## 两把钥匙（用户 2026-11-06 确认）
 *
 * 包内容用一把随机密钥（DEK）加密，DEK 再被「两把 KEK」分别包裹：
 * - **备份密码**（用户单独设）
 * - **恢复码**（已有的那张纸，作为第二把钥匙）
 *
 * 为什么要两把：只用备份密码的话，用户忘了密码 = 备份永远打不开；
 * 而恢复码本来就是要长期保管的东西，拿它当第二把钥匙不增加新的负担。
 * 结构和 vault.json 的 v2 两层密钥链是同一个思路，只是包裹对象不同。
 *
 * ## 文件格式
 *
 * ```
 * sbbak:1
 * <base64( headerJson | salt | iv | tag | cipher )>
 * ```
 *
 * 头部放在密文**里面**，但外层也明文重复一份关键的几个字段
 * （`inspectBackupPackage`），用途是：用户手里有多个包时，
 * 不解密也能认出「这个是哪天的、能不能恢复加密分支」。
 *
 * 真正的 header 和内容一起被加密，避免「未认证的头部被篡改」。
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { KDF, newSalt } from '../crypto/kdf'
import { VaultError } from '../crypto/errors'
import { parseRecoveryCode, recoveryKeyFromEntropy } from '../crypto/recovery'
import { attachmentStats, encodeBackupAttachmentSources, validateBackupAttachments, type BackupAttachmentPayload, type BackupAttachmentSource } from './attachments'

export const BACKUP_MAGIC = 'sbbak:1'

const IV_BYTES = 12
const TAG_BYTES = 16
const DEK_BYTES = 32
export const MAX_BACKUP_PLAINTEXT_BYTES = 512 * 1024 * 1024
export const MAX_BACKUP_PACKAGE_BYTES = 512 * 1024 * 1024
export const MAX_BACKUP_DATABASE_BYTES = 192 * 1024 * 1024
export const MAX_BACKUP_VAULT_BYTES = 8 * 1024 * 1024
export const MAX_BACKUP_SOURCE_BYTES = 192 * 1024 * 1024

export interface BackupPackageHeader {
  /** 备份时刻 */
  at: number
  appVersion: string
  /** 数据库 schema 版本 */
  schemaVersion: number
  /** 各表行数，还原后逐项比对 */
  counts: { table: string; count: number }[]
  /** 是否包含 vault.json（true = 加密分支可恢复） */
  hasVaultMeta: boolean
  /** 这个包可以用哪几种钥匙打开 */
  keySlots: ('password' | 'recovery')[]
  /** 数据库文件的字节数 */
  databaseBytes: number
  /** S22D1 added these fields; undefined means a legacy package without bodies. */
  attachmentCount?: number
  attachmentBytes?: number
}

/** 被加密的完整载荷 */
interface PackagePayload {
  header: BackupPackageHeader
  /** 数据库原始字节（base64）。还原时直接写回 .db */
  databaseBytes: string
  /** vault.json 原文。null = 备份时不带保险库（加密分支将无法恢复） */
  vaultMeta: string | null
  attachments: BackupAttachmentPayload[] | { sha256: string; size: number }[]
}

/** 两份被包裹的 DEK：一把用密码，一把用恢复码 */
interface WrappedKeys {
  byPassword: string | null
  byRecovery: string | null
}

/** 加密后落盘的完整结构（base64 之前的 JSON） */
interface PackageContainer {
  version: 1
  salt: string
  iv: string
  tag: string
  cipher: string
  /** 包裹块：解开 DEK 用。放在**密文外**，因为解 DEK 之前读不到密文里的东西 */
  keys: WrappedKeys
  /** 明文头部：给 `inspectBackupPackage` 用，不解密可见 */
  header: BackupPackageHeader
}

export interface CreateBackupOptions {
  /** 备份密码（至少 8 位） */
  password: string
  /** 恢复码原文（12 个词）。给了就有第二把钥匙 */
  recoveryText?: string
  appVersion: string
  schemaVersion: number
  counts: { table: string; count: number }[]
  /** VACUUM INTO 出来的那份库文件的字节 */
  databaseBytes: Buffer
  /** vault.json 原文；null = 不带（用户没设过主密码） */
  vaultMeta: string | null
  attachments?: BackupAttachmentSource[]
}

/**
 * 生成加密备份包。返回可直接写进 `.sbbak` 文件的文本。
 */
export async function createBackupPackage(options: CreateBackupOptions): Promise<string> {
  if (options.databaseBytes.length < 1 || options.databaseBytes.length > MAX_BACKUP_DATABASE_BYTES) throw new VaultError('BAD_FORMAT', '数据库快照大小超过安全上限。')
  const vaultBytes = options.vaultMeta === null ? 0 : Buffer.byteLength(options.vaultMeta, 'utf8')
  if (vaultBytes > MAX_BACKUP_VAULT_BYTES) throw new VaultError('BAD_FORMAT', 'vault.json 大小超过安全上限。')
  const proposedAttachments = options.attachments ?? []
  const proposedStats = attachmentStats(proposedAttachments)
  if (options.databaseBytes.length + vaultBytes + proposedStats.bytes > MAX_BACKUP_SOURCE_BYTES) throw new VaultError('BAD_FORMAT', '数据库、保险库与附件的源数据总量超过 192 MB 上限。')
  assertEstimatedPackageSize(options, vaultBytes)
  const attachments = encodeBackupAttachmentSources(proposedAttachments)
  const stats = attachmentStats(attachments)
  const dek = randomBytes(DEK_BYTES)
  const salt = newSalt()

  const header: BackupPackageHeader = {
    at: Date.now(),
    appVersion: options.appVersion,
    schemaVersion: options.schemaVersion,
    counts: options.counts,
    hasVaultMeta: options.vaultMeta !== null,
    keySlots: options.recoveryText ? ['password', 'recovery'] : ['password'],
    databaseBytes: options.databaseBytes.length,
    attachmentCount: stats.count,
    attachmentBytes: stats.bytes
  }

  const payload: PackagePayload = {
    header,
    databaseBytes: options.databaseBytes.toString('base64'),
    vaultMeta: options.vaultMeta,
    attachments
  }

  /* ── 1. 用 DEK 加密载荷 ─────────────────────────── */
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', dek, iv)
  cipher.setAAD(Buffer.from(BACKUP_MAGIC, 'utf8'))
  const payloadText = JSON.stringify(payload)
  if (Buffer.byteLength(payloadText, 'utf8') > MAX_BACKUP_PLAINTEXT_BYTES) throw new VaultError('BAD_FORMAT', '备份载荷超过 512 MB 安全上限。')
  const body = Buffer.concat([cipher.update(payloadText, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()

  /* ── 2. 用两把 KEK 包裹 DEK ─────────────────────── */
  const passwordKek = await deriveBackupKey(options.password, salt)
  const byPassword = wrapWith(passwordKek, dek, 'backup:password')

  let byRecovery: string | null = null
  if (options.recoveryText) {
    const { entropy } = parseRecoveryCode(options.recoveryText)
    const recoveryKek = recoveryKeyFromEntropy(entropy)
    byRecovery = wrapWith(recoveryKek, dek, 'backup:recovery')
    recoveryKek.fill(0)
  }

  dek.fill(0)
  passwordKek.fill(0)

  const container: PackageContainer = {
    version: 1,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    cipher: body.toString('base64'),
    keys: { byPassword, byRecovery },
    header
  }

  return `${BACKUP_MAGIC}\n${Buffer.from(JSON.stringify(container), 'utf8').toString('base64')}\n`
}

function assertEstimatedPackageSize(options: CreateBackupOptions, vaultBytes: number): void {
  const attachments = options.attachments ?? []
  const countBytes = options.counts.reduce((sum, item) => sum + Buffer.byteLength(item.table, 'utf8') * 6 + 64, 0)
  const attachmentJsonBytes = attachments.reduce((sum, item) => sum + base64Length(item.size) + Buffer.byteLength(item.mime ?? '', 'utf8') * 6 + 256, 0)
  const payloadBytes = 128 * 1024 + base64Length(options.databaseBytes.length) + vaultBytes * 6 + countBytes + attachmentJsonBytes
  const containerBytes = 64 * 1024 + base64Length(payloadBytes)
  const finalBytes = Buffer.byteLength(`${BACKUP_MAGIC}\n`, 'utf8') + base64Length(containerBytes) + 1
  if (payloadBytes > MAX_BACKUP_PLAINTEXT_BYTES || finalBytes > MAX_BACKUP_PACKAGE_BYTES) throw new VaultError('BAD_FORMAT', '预计备份包超过 512 MB 安全上限。')
}

function base64Length(bytes: number): number {
  return 4 * Math.ceil(bytes / 3)
}

/** 用哪把钥匙打开 */
export type BackupKey =
  | { kind: 'password'; password: string }
  | { kind: 'recovery'; recoveryText: string }

/**
 * 解开加密备份包。
 *
 * 两把钥匙任一可用：先试密码，密码不对再试恢复码（若调用方给了）。
 * **顺序很重要**：用户既然给了密码，优先用它；只有密码失败才转向恢复码，
 * 这样"密码正确"时不会因为多试一次恢复码而变慢。
 */
export async function openBackupPackage(
  text: string,
  key: BackupKey
): Promise<{ header: BackupPackageHeader; databaseBytes: Buffer; vaultMeta: string | null; attachments: BackupAttachmentPayload[] }> {
  const container = readContainer(text)

  const kek =
    key.kind === 'password'
      ? await deriveBackupKey(key.password, Buffer.from(container.salt, 'base64'))
      : recoveryKeyFromEntropy(parseRecoveryCode(key.recoveryText).entropy)

  let dek: Buffer
  try {
    const wrapped = key.kind === 'password' ? container.keys.byPassword : container.keys.byRecovery
    if (!wrapped) {
      throw new VaultError(
        'NO_KEY',
        key.kind === 'password'
          ? '这个备份包没有用密码加密，只能用恢复码打开。'
          : '这个备份包没有绑定恢复码，只能用备份密码打开。'
      )
    }
    dek = unwrapWith(kek, wrapped, key.kind === 'password' ? 'backup:password' : 'backup:recovery')
  } catch (err) {
    kek.fill(0)
    if (err instanceof VaultError && err.code === 'NO_KEY') throw err
    throw new VaultError(
      'BAD_PASSWORD',
      key.kind === 'password' ? '备份密码不正确。' : '恢复码不正确。'
    )
  }
  kek.fill(0)

  try {
    if (Buffer.byteLength(container.cipher, 'base64') > MAX_BACKUP_PLAINTEXT_BYTES) throw new VaultError('BAD_FORMAT', '备份载荷超过 512 MB 安全上限。')
    const decipher = createDecipheriv('aes-256-gcm', dek, Buffer.from(container.iv, 'base64'))
    decipher.setAAD(Buffer.from(BACKUP_MAGIC, 'utf8'))
    decipher.setAuthTag(Buffer.from(container.tag, 'base64'))
    const plain = Buffer.concat([decipher.update(Buffer.from(container.cipher, 'base64')), decipher.final()])
    const payload = JSON.parse(plain.toString('utf8')) as PackagePayload
    if (typeof payload.databaseBytes !== 'string' || Buffer.byteLength(payload.databaseBytes, 'base64') !== payload.header.databaseBytes || payload.header.databaseBytes < 1 || payload.header.databaseBytes > MAX_BACKUP_DATABASE_BYTES) throw new Error('备份数据库字节与包头不一致')
    if (payload.vaultMeta !== null && (typeof payload.vaultMeta !== 'string' || Buffer.byteLength(payload.vaultMeta, 'utf8') > MAX_BACKUP_VAULT_BYTES)) throw new Error('备份 vault.json 大小不正确')
    const attachments = validateBackupAttachments(payload.attachments, payload.header.attachmentCount, payload.header.attachmentBytes)
    return {
      header: payload.header,
      databaseBytes: Buffer.from(payload.databaseBytes, 'base64'),
      vaultMeta: payload.vaultMeta,
      attachments
    }
  } catch (err) {
    if (err instanceof VaultError) throw err
    throw new VaultError('BAD_FORMAT', '备份包内容损坏或已被篡改，无法读取。')
  } finally {
    dek.fill(0)
  }
}

/**
 * 只读外层信息（**不需要密码**）。
 * 用途：用户手里有好几个包，先认出哪个是哪天的、能不能恢复加密分支。
 */
export function inspectBackupPackage(text: string): { header: BackupPackageHeader; needsRecovery: boolean } {
  const container = readContainer(text)
  return {
    header: container.header,
    needsRecovery: container.keys.byPassword === null
  }
}

function readContainer(text: string): PackageContainer {
  const lines = text.trim().split('\n')
  if (lines[0]?.trim() !== BACKUP_MAGIC) {
    throw new VaultError('BAD_FORMAT', '这不是 Second Brain 的加密备份包（文件头不对）。')
  }
  let container: PackageContainer
  try {
    container = JSON.parse(Buffer.from((lines[1] ?? '').trim(), 'base64').toString('utf8')) as PackageContainer
  } catch {
    throw new VaultError('BAD_FORMAT', '备份包内容不完整，可能传输时被截断了。')
  }
  if (container.version !== 1 || !container.salt || !container.iv || !container.tag || !container.cipher) {
    throw new VaultError('BAD_FORMAT', '备份包格式不正确（可能来自别的版本）。')
  }
  return container
}

/** 备份密码 → KEK。参数与库相同（KDF 常量单一来源） */
function deriveBackupKey(password: string, salt: Buffer): Promise<Buffer> {
  const normalized = password.normalize('NFC')
  return new Promise((resolve, reject) => {
    scrypt(
      normalized,
      salt,
      KDF.keyLen,
      { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: KDF.maxmem },
      (err, key) => {
        if (err) {
          reject(new VaultError('INTERNAL', '备份密码的密钥派生失败。'))
          return
        }
        resolve(key)
      }
    )
  })
}

/** 用 KEK 包裹 DEK；AAD 里写明"这是哪个用途的包裹块" */
function wrapWith(kek: Buffer, dek: Buffer, purpose: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', kek, iv)
  cipher.setAAD(Buffer.from(purpose, 'utf8'))
  const body = Buffer.concat([cipher.update(dek), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}

function unwrapWith(kek: Buffer, wrapped: string, purpose: string): Buffer {
  const raw = Buffer.from(wrapped, 'base64')
  if (raw.length < IV_BYTES + TAG_BYTES + DEK_BYTES) {
    throw new VaultError('BAD_FORMAT', '备份包的钥匙块不完整。')
  }
  const iv = raw.subarray(0, IV_BYTES)
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)
  const body = raw.subarray(IV_BYTES + TAG_BYTES)
  const decipher = createDecipheriv('aes-256-gcm', kek, iv)
  decipher.setAAD(Buffer.from(purpose, 'utf8'))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(body), decipher.final()])
}

/**
 * 从包文本的片段（开头 / 结尾的已解码 JSON 文本）里找出明文头与钥匙块——不解密、不整包读。
 *
 * 加密备份的 base64 容器里 `cipher` 占绝大部分；现在写盘时 keys / header 在 JSON 末尾，
 * 所以只读包的结尾一段就够。找不到（格式变了或片段被截断）返回 null，调用方回退到整读。
 */
export function inspectBackupPackageFragments(fragments: readonly string[]): { header: BackupPackageHeader; needsRecovery: boolean } | null {
  let header: BackupPackageHeader | null = null
  let needsRecovery: boolean | null = null
  for (const fragment of fragments) {
    if (!header) {
      const parsed = findJsonObject(fragment, '"header":')
      if (parsed && typeof parsed === 'object' && typeof (parsed as { at?: unknown }).at === 'number') header = parsed as BackupPackageHeader
    }
    if (needsRecovery === null) {
      const keys = findJsonObject(fragment, '"keys":')
      if (keys && typeof keys === 'object' && 'byPassword' in keys) needsRecovery = (keys as { byPassword?: unknown }).byPassword === null
    }
    if (header && needsRecovery !== null) break
  }
  return header ? { header, needsRecovery: needsRecovery ?? false } : null
}

function findJsonObject(text: string, marker: string): unknown | null {
  const at = text.indexOf(marker)
  if (at < 0) return null
  let index = at + marker.length
  while (index < text.length && (text[index] === ' ' || text[index] === '\n' || text[index] === '\r' || text[index] === '\t')) index += 1
  if (text[index] !== '{') return null
  let depth = 0, inString = false, escaped = false
  for (let cursor = index; cursor < text.length; cursor += 1) {
    const ch = text[cursor]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        try { return JSON.parse(text.slice(index, cursor + 1)) as unknown } catch { return null }
      }
    }
  }
  return null
}
