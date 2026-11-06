/**
 * 备份调度（S10）：定时检查 + 退出补备份（用户 2026-11-06 定的 A+B）。
 *
 * ## 为什么两个触发点
 *
 * - **定时**：应用开着的时候，到点检查。用户不用管。
 * - **退出补一次**：应用不开着就永远不备份。关窗口前补一次，
 *   覆盖「白天用、晚上关」的常见场景。
 *
 * 两者共用 `shouldBackupNow`，所以不会重复：
 * `lastBackupAt` 落在今天就跳过。
 *
 * ## 为什么退出补备份要 `ignoreHour`
 *
 * 用户可能白天关机、晚上 22 点退出。如果按凌晨 3 点的时间点判断，
 * 今天永远不会备份。退出时忽略时间点，只判断「今天备份过没有」。
 *
 * ## 退出备份为什么要等
 *
 * `before-quit` 里如果直接起异步任务，Electron 会立刻退出，
 * 备份写到一半就断了。所以必须 `event.preventDefault()`，
 * 等备份完成后真正退出。这个等待有上限，不能因为备份卡住让应用关不掉。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Database } from '../db/database'
import { pruneEncryptedBackups, type EncryptedBackupResult } from './encrypted'
import { createEncryptedBackup } from './encrypted'
import type { BackupConfigStore, BackupConfig } from './config'
import { shouldBackupNow } from './config'

export interface BackupRuntime {
  getDb: () => Database | null
  /** 源库路径；null = 库没打开 */
  getDbPath: () => string | null
  /** vault.json 路径；文件不存在时返回 null */
  getVaultMetaPath: () => string | null
  getBackupsRoot: () => string
  store: BackupConfigStore
  /** schema 版本，写进包头 */
  getSchemaVersion: () => number
  appVersion: string
}

let runtime: BackupRuntime | null = null
let intervalTimer: ReturnType<typeof setInterval> | null = null
let running: Promise<EncryptedBackupResult | null> | null = null
let lastResult: (EncryptedBackupResult & { trigger: 'timer' | 'quit' | 'manual' }) | null = null

export function configureBackup(next: BackupRuntime): void {
  runtime = next
}

export function lastBackupResult(): (EncryptedBackupResult & { trigger: string }) | null {
  return lastResult
}

/**
 * 启动定时检查。
 *
 * 检查间隔是 10 分钟而不是「每天一次」：应用可能整天不重启，
 * 一个 setInterval(24h) 的首次触发时间不可控。
 * 10 分钟一次的成本极低（只读一个 JSON 判断），
 * 而它保证「到点后 10 分钟内一定会备份」。
 */
export function startBackupScheduler(intervalMs = 10 * 60 * 1000): void {
  stopBackupScheduler()
  intervalTimer = setInterval(() => {
    void tick('timer')
  }, intervalMs)
  // 启动时立刻检查一次：上次没备份成（应用关了很久）要补上
  void tick('timer')
}

export function stopBackupScheduler(): void {
  if (intervalTimer) {
    clearInterval(intervalTimer)
    intervalTimer = null
  }
}

/** 定时触发的一次检查 */
async function tick(trigger: 'timer'): Promise<void> {
  if (!runtime) return
  if (running) return // 上一轮还没跑完，跳过

  const config = await runtime.store.status()
  if (!shouldBackupNow(config, Date.now())) return

  await execute(trigger)
}

/**
 * 执行一次备份。
 *
 * 这是唯一真正调 `createEncryptedBackup` 的地方，
 * 定时 / 退出 / 手动三个入口都走它，保证行为一致。
 */
export async function execute(trigger: 'timer' | 'quit' | 'manual'): Promise<EncryptedBackupResult | null> {
  if (!runtime) return null
  if (running) return running

  running = (async () => {
    const config = await runtime!.store.status()

    /* 密码必须存在：定时备份是无人值守的，没有密码就没法打包。
     * 这不是错误，是「用户还没设置」——所以不记 lastError，
     * 只返回一个带说明的结果。 */
    const password = await runtime!.store.readPassword()
    if (!password) {
      const skipped = {
        ok: false,
        file: null,
        header: null,
        bytes: 0,
        verify: { ok: false, problem: '没有设置备份密码' },
        message: '定时备份已跳过：还没有设置备份密码。请在设置里设置一次。',
        trigger
      }
      lastResult = { ...skipped, trigger }
      return lastResult
    }

    const db = runtime!.getDb()
    const dbPath = runtime!.getDbPath()
    if (!db || !dbPath) {
      const failed = {
        ok: false,
        file: null,
        header: null,
        bytes: 0,
        verify: { ok: false, problem: '数据库没打开' },
        message: '备份失败：数据库没打开。',
        trigger
      }
      lastResult = { ...failed, trigger }
      return lastResult
    }

    const result = await createEncryptedBackup({
      db,
      sourcePath: dbPath,
      backupsRoot: runtime!.getBackupsRoot(),
      vaultMetaPath: runtime!.getVaultMetaPath(),
      password,
      appVersion: runtime!.appVersion,
      schemaVersion: runtime!.getSchemaVersion()
    })

    await runtime!.store.recordRun({
      ok: result.ok,
      at: Date.now(),
      error: result.ok ? null : result.message
    })

    /* 滚动保留：只在成功后备份清理，避免把唯一一份好备份删掉 */
    if (result.ok) {
      pruneEncryptedBackups(runtime!.getBackupsRoot(), config.keep)
    }

    lastResult = { ...result, trigger }
    return lastResult
  })()

  try {
    return await running
  } finally {
    running = null
  }
}

/**
 * 退出前的补备份。
 *
 * 调用方（`before-quit`）必须等这个 Promise，
 * 否则 Electron 会立刻退出、备份写一半。
 *
 * 返回 null 表示「今天已经备份过，不用补」。
 */
export async function backupBeforeQuit(): Promise<EncryptedBackupResult | null> {
  if (!runtime) return null
  const config = await runtime.store.status()
  if (!shouldBackupNow(config, Date.now(), { ignoreHour: true })) return null
  return execute('quit')
}

/** 仅供测试：读配置里的「该不该备份」判断（不触发实际备份） */
export function wouldBackupNow(config: BackupConfig, now: number, ignoreHour?: boolean): boolean {
  return shouldBackupNow(config, now, ignoreHour === undefined ? undefined : { ignoreHour })
}

export { join, existsSync }
