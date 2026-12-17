/**
 * 加密备份的编排（S10）。
 *
 * ## 流程（每一步失败都不算备份成功）
 *
 * 1. 用 `VACUUM INTO` 生成一致快照（S8.0 已有，不重复实现）
 * 2. 读快照字节 + 读 vault.json
 * 3. 打成加密包
 * 4. **把包解回来，还原到一个临时目录，逐表行数比对**
 * 5. 通过才算成功，才允许滚动清理旧包
 *
 * 第 4 步是整件事的核心。AGENTS §6 说「只备份不验证等于没备份」——
 * 加密备份比明文备份**更需要**验证，因为多了一层可能解不开的东西：
 * 密码错、KEK 包裹错、包格式坏，任何一处出错都会得到一个
 * 「文件存在、大小正常、但永远打不开」的备份。这种东西比没有备份更危险，
 * 因为用户会以为自己是安全的。
 *
 * ## 还原到临时目录而不是原库
 *
 * 验证时把包解开、写成一个临时 .db，再打开它数行数。
 * **不去动原来的库**：验证失败时原库必须完好——
 * 否则「备份坏了」和「库被验证过程弄坏了」就分不清了。
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { openAppDatabase } from '../db/index'
import { backupDatabase, countAll, type TableCount } from './index'
import {
  createBackupPackage,
  openBackupPackage,
  inspectBackupPackage,
  inspectBackupPackageFragments,
  BACKUP_MAGIC,
  type BackupKey,
  type BackupPackageHeader,
  MAX_BACKUP_DATABASE_BYTES,
  MAX_BACKUP_PACKAGE_BYTES,
  MAX_BACKUP_VAULT_BYTES
} from './package'
import { VaultError } from '../crypto/errors'
import type { Database } from '../db/database'
import { collectBackupAttachments, materializeBackupAttachments, validateDatabaseAttachmentManifest } from './attachments'
import { readRegularFileLimited } from './safe-file'

export interface EncryptedBackupOptions {
  db: Database
  sourcePath: string
  /** 备份根目录（包会放在 `<root>/<stamp>/` 下） */
  backupsRoot: string
  /** vault.json 路径；文件不存在时传 null（未设主密码） */
  vaultMetaPath: string | null
  password: string
  recoveryText?: string
  appVersion: string
  schemaVersion: number
  /** Content-addressed attachment root; required when live attachment rows exist. */
  attachmentsRoot?: string | null
  now?: number
}

export interface EncryptedBackupResult {
  ok: boolean
  /** 包文件路径 */
  file: string | null
  header: BackupPackageHeader | null
  bytes: number
  /** 验证结果 */
  verify: { ok: boolean; problem: string | null }
  /** 出问题时的可读说明 */
  message: string
}

/**
 * 生成一份**已验证可还原**的加密备份。
 */
export async function createEncryptedBackup(options: EncryptedBackupOptions): Promise<EncryptedBackupResult> {
  const { db, sourcePath, backupsRoot, vaultMetaPath, password, recoveryText, appVersion, schemaVersion } = options
  const now = options.now ?? Date.now()

  /* ── 1. 一致快照 ─────────────────────────────────── */
  let snapshotPath: string
  /** backupDatabase 自己建的那个目录（里面是明文快照 + manifest） */
  let snapshotDir: string
  let expectedCounts: TableCount[]
  try {
    const snap = backupDatabase({ db, sourcePath, backupsRoot, now })
    snapshotPath = snap.manifest.file
    snapshotDir = snap.dir
    expectedCounts = snap.manifest.counts
  } catch (err) {
    return fail(`生成快照失败：${err instanceof Error ? err.message : String(err)}`)
  }

  /* ── 2. 读字节 + vault.json ──────────────────────── */
  let vaultMeta: string | null = null
  let databaseBytes: Buffer
  try {
    if (vaultMetaPath && existsSync(vaultMetaPath)) {
      vaultMeta = readRegularFileLimited(vaultMetaPath, { root: dirname(vaultMetaPath), maxBytes: MAX_BACKUP_VAULT_BYTES, label: 'vault.json' }).toString('utf8')
    }
    databaseBytes = readRegularFileLimited(snapshotPath, { root: snapshotDir, maxBytes: MAX_BACKUP_DATABASE_BYTES, label: '数据库快照' })
  } catch (err) {
    rmSync(snapshotDir, { recursive: true, force: true })
    return fail(`读取备份源文件失败：${err instanceof Error ? err.message : String(err)}`)
  }
  let attachments
  try {
    attachments = collectBackupAttachments(db, options.attachmentsRoot)
  } catch (err) {
    rmSync(snapshotDir, { recursive: true, force: true })
    return fail(`收集附件失败：${err instanceof Error ? err.message : String(err)}`)
  }

  /* ── 3. 打包 ─────────────────────────────────────── */
  let packageText: string
  try {
    packageText = await createBackupPackage({
      password,
      ...(recoveryText ? { recoveryText } : {}),
      appVersion,
      schemaVersion,
      counts: expectedCounts,
      databaseBytes,
      vaultMeta,
      attachments
    })
  } catch (err) {
    rmSync(snapshotDir, { recursive: true, force: true })
    return fail(err instanceof VaultError ? err.message : `打包失败：${String(err)}`)
  }
  if (Buffer.byteLength(packageText, 'utf8') > MAX_BACKUP_PACKAGE_BYTES) {
    rmSync(snapshotDir, { recursive: true, force: true })
    return fail('打包失败：备份包超过 512 MB 安全上限')
  }

  /* 包文件放在快照目录里，与快照同名但扩展名不同 */
  /* 把包放进**快照自己的目录**里，而不是另建一个。
   * 另建目录会留下两个目录：一个装明文快照、一个装包，
   * 而明文那个没人清理——正是要避免的东西。 */
  const packagePath = join(snapshotDir, PACKAGE_FILENAME)
  /* 防御旧版本或异常中断留下的 proof：新包落盘前先让旧证明失效。 */
  rmSync(join(snapshotDir, VERIFIED_MARKER_FILENAME), { force: true })
  writeFileSync(packagePath, packageText, 'utf8')

  /* 中间产物必须整个删掉：快照是**明文**的 .db，
   * 留着就抵消了加密备份的意义。
   * 删的是中间产物，不是用户的备份——包已经写好了。 */
  rmSync(snapshotPath, { force: true })
  rmSync(join(snapshotDir, 'manifest.json'), { force: true })

  /* ── 4. 解回来，还原到临时目录，逐表比对 ─────────── */
  const verify = await verifyPackage(packagePath, expectedCounts, password)

  if (!verify.ok) {
    /* 验证不过：**保留包文件**让用户排查（它可能是唯一的东西了），
     * 但要明确报告失败。 */
    return {
      ok: false,
      file: packagePath,
      header: null,
      bytes: Buffer.byteLength(packageText, 'utf8'),
      verify,
      message: `备份已生成但**验证失败**：${verify.problem}。包文件已保留：${packagePath}`
    }
  }

  const header = inspectBackupPackage(packageText).header
  try {
    const sha256 = createHash('sha256').update(packageText, 'utf8').digest('hex')
    writeFileSync(join(snapshotDir, VERIFIED_MARKER_FILENAME), `${JSON.stringify({ version: 1, at: header.at, sha256 })}\n`, 'utf8')
  } catch (err) {
    const problem = `无法写入验证标记：${err instanceof Error ? err.message : String(err)}`
    return {
      ok: false,
      file: packagePath,
      header,
      bytes: Buffer.byteLength(packageText, 'utf8'),
      verify: { ok: false, problem },
      message: `备份已验证但${problem}。包文件已保留，不会参与自动清理。`
    }
  }

  return {
    ok: true,
    file: packagePath,
    header,
    bytes: Buffer.byteLength(packageText, 'utf8'),
    verify,
    message: `备份完成并已验证可还原：${expectedCounts.map((c) => `${c.table} ${c.count}`).join(' · ')}`
  }
}

/**
 * 验证一个加密备份包：解开 → 写到临时文件 → 打开 → 逐表行数比对。
 *
 * **不动原库**：验证时新建一个临时目录，用完删掉。
 */
export async function verifyPackage(
  packagePath: string,
  expectedCounts: TableCount[],
  password: string
): Promise<{ ok: boolean; problem: string | null }> {
  const tempDir = join(tmpdir(), `sb-verify-${Date.now()}-${Math.random().toString(16).slice(2)}`)

  try {
    const text = readBackupPackageText(packagePath)
    let opened
    try {
      opened = await openBackupPackage(text, { kind: 'password', password })
    } catch (err) {
      return {
        ok: false,
        problem: err instanceof VaultError ? err.message : `备份包打不开：${String(err)}`
      }
    }

    mkdirSync(tempDir, { recursive: true })
    const restoredPath = join(tempDir, 'second-brain.db')
    writeFileSync(restoredPath, opened.databaseBytes)
    if (opened.attachments.length > 0) materializeBackupAttachments(join(tempDir, 'attachments'), opened.attachments)

    /* 还原出来的库能不能打开、行数对不对——这是「可还原」的全部含义 */
    let restored
    try {
      restored = openAppDatabase(restoredPath)
    } catch (err) {
      return {
        ok: false,
        problem: `还原出来的库打不开（备份已损坏）：${err instanceof Error ? err.message : String(err)}`
      }
    }

    try {
      const actual = countAll(restored.db)
      const problems: string[] = []
      for (const expected of expectedCounts) {
        const got = actual.find((a) => a.table === expected.table)
        if (!got) {
          problems.push(`缺少表 ${expected.table}`)
          continue
        }
        if (Number(got.count) !== expected.count) {
          problems.push(`${expected.table}（备份时 ${expected.count}，还原后 ${got.count}）`)
        }
      }
      if (problems.length > 0) {
        return { ok: false, problem: `还原后行数对不上：${problems.join('；')}` }
      }

      /* vault.json 必须在：没有它，加密分支的内容永远解不开 */
      if (opened.header.hasVaultMeta && opened.vaultMeta === null) {
        return { ok: false, problem: '包声明包含 vault.json，但实际没有' }
      }

      const attachmentBytes = opened.attachments.reduce((sum, item) => sum + item.size, 0)
      if (opened.header.attachmentCount !== undefined &&
          (opened.header.attachmentCount !== opened.attachments.length || opened.header.attachmentBytes !== attachmentBytes)) {
        return { ok: false, problem: '附件统计与包头不一致' }
      }
      if (opened.header.attachmentCount !== undefined) validateDatabaseAttachmentManifest(restored.db, opened.attachments)

      return { ok: true, problem: null }
    } finally {
      restored.close()
    }
  } catch (err) {
    return {
      ok: false,
      problem: `验证过程出错：${err instanceof Error ? err.message : String(err)}`
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

/**
 * 用恢复码验证一个备份包（用户忘了备份密码时的路）。
 * 与 `verifyPackage` 同一个判据，只是换了一把钥匙。
 */
export async function openBackupWithRecovery(packagePath: string, recoveryText: string): Promise<{
  ok: boolean
  header: BackupPackageHeader | null
  databaseBytes: Buffer | null
  vaultMeta: string | null
  problem: string | null
}> {
  try {
    const text = readBackupPackageText(packagePath)
    const opened = await openBackupPackage(text, { kind: 'recovery', recoveryText })
    return {
      ok: true,
      header: opened.header,
      databaseBytes: opened.databaseBytes,
      vaultMeta: opened.vaultMeta,
      problem: null
    }
  } catch (err) {
    return {
      ok: false,
      header: null,
      databaseBytes: null,
      vaultMeta: null,
      problem: err instanceof VaultError ? err.message : String(err)
    }
  }
}

function fail(message: string): EncryptedBackupResult {
  return { ok: false, file: null, header: null, bytes: 0, verify: { ok: false, problem: message }, message }
}

export type { BackupKey }

/**
 * 滚动保留：最近 N 份与最近 12 个成功月份的月末包取并集。
 *
 * ## 三条纪律（每一条都对应一次可能的灾难）
 *
 * 1. **只删验证成功的 `.sbbak`**：没有验证标记的旧包或失败包一律不碰；
 *    同目录里的用户文件也不删除。
 * 2. **至少留 1 份**：`keep` 传 0 或负数时兜底成 1。
 *    把全部备份删光比多占几个 MB 危险得多。
 * 3. **删之前确认新包存在且能打开**：调用方只在成功后才调它，
 *    但这里再自检一次——它是文件删除的最后一道闸。
 */
export function pruneEncryptedBackups(backupsRoot: string, keep: number): string[] {
  const actualKeep = Math.max(1, Math.floor(keep))
  if (!existsSync(backupsRoot)) return []

  const entries = readdirSync(backupsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)

  const packages: { dir: string; file: string; marker: string; at: number }[] = []
  for (const name of entries) {
    const dir = join(backupsRoot, name)
    const file = join(dir, PACKAGE_FILENAME)
    const marker = join(dir, VERIFIED_MARKER_FILENAME)
    if (!existsSync(file) || !existsSync(marker)) continue
    try {
      const proof = JSON.parse(readVerifiedMarkerText(marker)) as { version?: unknown; at?: unknown; sha256?: unknown }
      const actualSha256 = createHash('sha256').update(readBackupPackageText(file)).digest('hex')
      if (proof.version === 1 && typeof proof.at === 'number' && Number.isFinite(proof.at) &&
          typeof proof.sha256 === 'string' && proof.sha256 === actualSha256) {
        packages.push({ dir, file, marker, at: proof.at })
      }
    } catch {
      /* 标记损坏等同于无法证明验证成功：保留，不清理。 */
    }
  }

  packages.sort((a, b) => b.at - a.at)

  if (packages.length <= actualKeep) return []

  const keepDirs = new Set(packages.slice(0, actualKeep).map((item) => item.dir))
  const monthly = new Map<string, (typeof packages)[number]>()
  for (const item of packages) {
    const date = new Date(item.at)
    const key = `${date.getFullYear()}-${date.getMonth()}`
    if (!monthly.has(key)) monthly.set(key, item)
  }
  for (const item of [...monthly.values()].slice(0, MONTHLY_ARCHIVE_LIMIT)) keepDirs.add(item.dir)

  const removed: string[] = []
  for (const old of packages.filter((item) => !keepDirs.has(item.dir))) {
    /* 自检：确认最新那一份确实在（否则不删任何东西） */
    const newest = packages[0]!
    if (!existsSync(newest.file) || !existsSync(newest.marker)) return []

    try {
      rmSync(old.file, { force: true })
      rmSync(old.marker, { force: true })
      if (readdirSync(old.dir).length === 0) rmdirSync(old.dir)
      removed.push(old.dir)
    } catch {
      /* 删不掉就跳过；下次再试，不因为一个目录失败而中断 */
    }
  }
  return removed
}

/** 包在目录里的固定文件名 */
export const PACKAGE_FILENAME = 'second-brain.sbbak'
export const VERIFIED_MARKER_FILENAME = 'verified.json'
export const MONTHLY_ARCHIVE_LIMIT = 12

/**
 * 列出已有的加密备份（新的在前）。
 *
 * 与 S8.0 的 `listBackups` 同样的纪律：**只列出真正能用的**。
 * 目录里没有 .sbbak 的、包文件是 0 字节的都不算——
 * 设置面板显示一份假备份，比不显示更糟。
 */
export function listEncryptedBackups(backupsRoot: string): {
  dir: string
  file: string
  bytes: number
  at: number
  header: BackupPackageHeader | null
}[] {
  if (!existsSync(backupsRoot)) return []

  const dirs = readdirSync(backupsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse()

  const out: {
    dir: string
    file: string
    bytes: number
    at: number
    header: BackupPackageHeader | null
  }[] = []

  for (const name of dirs) {
    const dir = join(backupsRoot, name)
    const file = join(dir, PACKAGE_FILENAME)
    if (!existsSync(file)) continue
    try {
      const stat = statSync(file)
      if (stat.size === 0) continue // 空文件不算备份
      /* 头部可以不解密就读出来：用它显示「这包是哪天的、含不含 vault.json」 */
      const header = inspectBackupFileHeader(file).header
      out.push({ dir, file, bytes: stat.size, at: header.at, header })
    } catch {
      /* 读不懂的包跳过，不让一个坏文件炸掉整个列表 */
    }
  }
  return out
}

/** All backup consumers share one bounded read, including listing and pruning. */
export function readBackupPackageText(file: string, maxBytes = MAX_BACKUP_PACKAGE_BYTES): string {
  return readRegularFileLimited(file, { root: dirname(file), maxBytes, label: '备份包' }).toString('utf8')
}

/**
 * 只读包开头 / 结尾各一段，解出明文头（不解密、不把整个包读进内存）。
 *
 * 目录里可能攒着很多大备份包：以前 listEncryptedBackups 对每个包都整包读入再做 base64
 * 与 JSON.parse，12 个几 MB 的包就要约 1 秒，点「保险库」时整个主进程被同步卡住。
 * 头部 / 钥匙块在容器 JSON 的末尾，所以读结尾一段就能解析；找不到（格式变了或片段被截断）
 * 就回退到整包读取的 inspectBackupPackage，行为与以前一致。
 */
function inspectBackupFileHeader(file: string): { header: BackupPackageHeader; needsRecovery: boolean } {
  const size = statSync(file).size
  const magicBytes = Buffer.byteLength(BACKUP_MAGIC) + 1
  if (size > magicBytes) {
    const fd = openSync(file, 'r')
    try {
      const readChunk = (offset: number, length: number): string => {
        const buffer = Buffer.alloc(length)
        const read = readSync(fd, buffer, 0, length, offset)
        return buffer.toString('utf8', 0, read)
      }
      if (readChunk(0, magicBytes) === `${BACKUP_MAGIC}\n`) {
        /* base64 区域 = 首行之后到末尾换行之前；末尾的 '\n' 不算，否则四字符一组对不齐。 */
        const region = size - magicBytes - 1
        /* base64 必须从四字符一组的位置开始才解得对：长度向下取整到 4 的倍数 */
        const headLength = Math.min(region, 64 * 1024)
        const tailLength = Math.min(region, 128 * 1024)
        const headBytes = headLength - (headLength % 4), tailBytes = tailLength - (tailLength % 4)
        const head = headBytes > 0 ? Buffer.from(readChunk(magicBytes, headBytes), 'base64').toString('utf8') : ''
        const tail = tailBytes > 0 ? Buffer.from(readChunk(magicBytes + region - tailBytes, tailBytes), 'base64').toString('utf8') : ''
        const partial = inspectBackupPackageFragments([tail, head])
        if (partial) return partial
      }
    } finally {
      closeSync(fd)
    }
  }
  return inspectBackupPackage(readBackupPackageText(file))
}

export function readVerifiedMarkerText(file: string, maxBytes = 4096): string {
  return readRegularFileLimited(file, { root: dirname(file), maxBytes, label: '备份验证标记' }).toString('utf8')
}
