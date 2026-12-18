/**
 * S8.0 · 数据库备份与「验证可还原」（D31 的硬性前置）。
 *
 * 为什么这个模块必须在加密之前就存在：
 * **数据库不在 git 里。** 代码可以 `git revert`，被写坏的 `.db` 不能。
 * S8.4 要做的是「把存量明文加密写回同一列」，写错一个循环正文就没了——
 * 那时唯一有用的工具就是这里产出的副本。
 *
 * 实现选择：用 SQLite 的 `VACUUM INTO`，不是 fs.copyFile。
 * - 本项目跑在 WAL 模式，直接复制 `.db` 可能只拷到**一半**（新数据还在 -wal 里）
 * - `VACUUM INTO` 由 SQLite 自己生成一致快照，实测副本自动是 delete 模式（无 -wal 依赖）
 * - 实测：目标文件已存在时它直接报错（`output file already exists`），
 *   不会静默覆盖 —— 正好符合「备份不该悄悄盖掉旧的」
 *
 * 产物结构：
 *   <userData>/backups/<时间戳>/second-brain.db     ← 副本
 *   <userData>/backups/<时间戳>/manifest.json       ← 备份时各表行数，用于验证
 *
 * 注意：这个文件不 import electron，验收脚本可以脱离 GUI 直接跑。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Database } from '../db/database'
import { openAppDatabase } from '../db/index'

/** 参与校验的表。故意把 `schema_version` 排除——它由迁移维护，不是业务数据 */
const BUSINESS_TABLES = [
  'role',
  'branch',
  'template',
  'entry',
  'entry_history',
  'entry_role',
  'ref',
  'attachment',
  'weight_stat',
  'graph_node_position',
  'graph_expansion',
  /** S24：public / shared 条目的语义向量（敏感条目永不落盘）。 */
  'entry_embedding'
] as const

/**
 * 判断"这份备份里到底有没有人的东西"要看的表。
 *
 * 为什么不能沿用「所有业务表都是 0 行」：迁移 v2 给新库预置了 3 个模板，
 * 于是**刚建的空库也有 3 行 template**，那条判据永远不成立 —— 空库备份
 * 会被当成可用备份放过去。
 *
 * 这里看「用户真正记下的东西」：没有角色 / 没有分支 / 没有条目 = 这个库还没被用过。
 * 预置模板不算，因为它们是程序塞的，换台机器重新建库就又有三个，救不回来任何记忆。
 */
const MEANINGFUL_TABLES = ['role', 'branch', 'entry'] as const

export interface TableCount {
  table: string
  count: number
}

export interface BackupManifest {
  /** 备份完成的时刻（epoch ms） */
  at: number
  /** 源库路径 */
  source: string
  /** 副本路径 */
  file: string
  bytes: number
  /** schema 版本，还原时用于判断兼容性 */
  schemaVersion: number
  /** 备份时每张表的行数 —— 验证还原时逐项比对 */
  counts: TableCount[]
}

export interface BackupResult {
  manifest: BackupManifest
  dir: string
}

/** 列表项：manifest + 磁盘上的目录路径（由遍历得出，不从 file 路径反推） */
export interface BackupEntry extends BackupManifest {
  dir: string
}

export interface VerifyResult {
  ok: boolean
  /** 失败原因（ok=false 时非空），写成能直接给用户看的中文 */
  problem: string | null
  expected: TableCount[]
  actual: TableCount[]
}

/** 时间戳目录名：2026-11-02T20-31-05-123Z（Windows 文件名不允许冒号） */
function stampDir(now: number): string {
  return new Date(now).toISOString().replace(/:/g, '-')
}

export function countAll(db: Database): TableCount[] {
  return BUSINESS_TABLES.map((table) => {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get<{ n: number }>()
    return { table, count: row ? Number(row.n) : 0 }
  })
}

/** `VACUUM INTO 'path'` 里路径要用单引号包裹，内部单引号转义成两个 */
function sqlQuotePath(path: string): string {
  return path.split('\\').join('/').split("'").join("''")
}

/**
 * 备份源库到一个新目录，并立刻返回 manifest。
 *
 * 注意：**这里只负责产出副本**，验证由 `verifyBackup` 单独做——
 * 分成两步是为了让调用方能明确「备份成功」和「备份可用」是两件事
 * （AGENTS §6：只备份不验证等于没备份）。
 */
export function backupDatabase(options: {
  db: Database
  sourcePath: string
  backupsRoot: string
  now?: number
}): BackupResult {
  const { db, sourcePath, backupsRoot } = options
  const now = options.now ?? Date.now()

  if (!existsSync(backupsRoot)) mkdirSync(backupsRoot, { recursive: true })

  // 同一毫秒内重复备份时加序号，避免撞目录
  let dir = join(backupsRoot, stampDir(now))
  let attempt = 1
  while (existsSync(dir)) {
    attempt += 1
    dir = join(backupsRoot, `${stampDir(now)}-${attempt}`)
  }
  mkdirSync(dir, { recursive: true })

  const file = join(dir, 'second-brain.db')
  const counts = countAll(db)
  const schemaVersion =
    db.prepare('SELECT MAX(version) AS v FROM schema_version').get<{ v: number | null }>()?.v ?? 0

  // SQLite 自己生成一致快照；WAL 里未 checkpoint 的数据也会带上
  db.exec(`VACUUM INTO '${sqlQuotePath(file)}'`)

  const manifest: BackupManifest = {
    at: now,
    source: sourcePath,
    file,
    bytes: statSync(file).size,
    schemaVersion,
    counts
  }

  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  return { manifest, dir }
}

/**
 * 验证备份**真的能还原**。
 *
 * 不是看文件存不存在、大小对不对——那证明不了任何事。
 * 这里真的用 sqlite 打开副本、逐表数行数、和备份时记录的期望值比对。
 */
export function verifyBackup(manifest: BackupManifest): VerifyResult {
  if (!existsSync(manifest.file)) {
    return {
      ok: false,
      problem: `备份文件不见了：${manifest.file}`,
      expected: manifest.counts,
      actual: []
    }
  }

  let reopened
  try {
    reopened = openAppDatabase(manifest.file)
  } catch (err) {
    return {
      ok: false,
      problem: `备份文件打不开（可能已损坏）：${err instanceof Error ? err.message : String(err)}`,
      expected: manifest.counts,
      actual: []
    }
  }

  try {
    const actual = countAll(reopened.db)
    const mismatches = manifest.counts.filter((expected) => {
      const got = actual.find((item) => item.table === expected.table)
      return !got || got.count !== expected.count
    })

    if (mismatches.length > 0) {
      const detail = mismatches
        .map((m) => {
          const got = actual.find((item) => item.table === m.table)
          return `${m.table}（备份时 ${m.count} 行，副本里 ${got ? got.count : '缺失'} 行）`
        })
        .join('；')
      return { ok: false, problem: `副本内容和源库对不上：${detail}`, expected: manifest.counts, actual }
    }

    /*
     * 空库也能"一致"，但那不像是一份能救命的备份。
     * 判据看「有没有人的东西」（角色 / 分支 / 条目三张表全空），不是「所有表 0 行」：
     * 新库自带 3 个预置模板，template 永远不是 0。
     */
    const isEmpty = MEANINGFUL_TABLES.every((table) => {
      const got = actual.find((item) => item.table === table)
      return !got || got.count === 0
    })
    if (isEmpty) {
      return {
        ok: false,
        problem: '副本是空的（没有角色、没有分支、没有条目），不像是一份可用的备份',
        expected: manifest.counts,
        actual
      }
    }

    return { ok: true, problem: null, expected: manifest.counts, actual }
  } finally {
    reopened.close()
  }
}

/** 备份 + 验证，一步到位。只有两步都过才返回 ok */
export function backupAndVerify(options: {
  db: Database
  sourcePath: string
  backupsRoot: string
  now?: number
}): { ok: boolean; result: BackupResult; verify: VerifyResult } {
  const result = backupDatabase(options)
  const verify = verifyBackup(result.manifest)
  return { ok: verify.ok, result, verify }
}

/**
 * 备份 + 验证，但**永不抛错**——失败也返回 `{ ok: false, problem }`。
 *
 * 为什么需要这个版本：`backupAndVerify` 在备份目录建不出来时（磁盘满、
 * 路径被占用、权限不足）会直接抛。迁移流程调用它时，用户看到的是
 * 一段 Node 栈而不是「备份失败，已中止」——而这恰恰是最需要说人话的时刻。
 *
 * 返回值与 `backupAndVerify` 兼容（多了 `problem`），调用方可以只在
 * 「需要给出可读失败原因」的地方用它。
 */
export function tryBackupAndVerify(options: {
  db: Database
  sourcePath: string
  backupsRoot: string
  now?: number
}): { ok: boolean; result: BackupResult | null; verify: VerifyResult | null; problem?: string } {
  try {
    const result = backupDatabase(options)
    const verify = verifyBackup(result.manifest)
    return {
      ok: verify.ok,
      result,
      verify,
      ...(verify.ok || !verify.problem ? {} : { problem: verify.problem })
    }
  } catch (err) {
    return {
      ok: false,
      result: null,
      verify: null,
      problem: `备份没能创建：${err instanceof Error ? err.message : String(err)}`
    }
  }
}

/**
 * 列出已有备份（新的在前），给设置面板显示用。`dir` 是备份目录的绝对路径。
 *
 * **只列出真正可用的备份**：manifest 存在但 .db 已经没了的目录不算备份。
 * 理由：这种「残缺目录」如果混进列表，(1) 设置面板会显示一份假备份，
 * (2) 滚动保留的计数也会被它带偏（实测导致断言偶发失败）。
 */
export function listBackups(backupsRoot: string): BackupEntry[] {
  if (!existsSync(backupsRoot)) return []
  const out: BackupEntry[] = []
  for (const name of readdirSync(backupsRoot)) {
    const dir = join(backupsRoot, name)
    const manifestPath = join(dir, 'manifest.json')
    if (!existsSync(manifestPath)) continue
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as BackupManifest
      // 文件本体不在 = 这份备份已经废了，不该出现在列表里
      if (!manifest.file || !existsSync(manifest.file)) continue
      out.push({ ...manifest, dir })
    } catch {
      /* 损坏的 manifest 跳过，不影响其它备份 */
    }
  }
  return out.sort((a, b) => b.at - a.at)
}

/** 删除最旧的备份，只保留最近 keep 份（滚动保留，D15 的备份策略要用的） */
export function pruneBackups(backupsRoot: string, keep: number): string[] {
  const all = listBackups(backupsRoot)
  const removed: string[] = []
  for (const entry of all.slice(keep)) {
    try {
      rmSync(entry.dir, { recursive: true, force: true })
      removed.push(entry.dir)
    } catch {
      /* 删不掉就留着，不因为清理失败而中断备份流程 */
    }
  }
  return removed
}
