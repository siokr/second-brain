/**
 * 保险库 IPC（S8.3）：状态 / 设置主密码 / 解锁 / 锁定 / 恢复码。
 *
 * ## 一条贯穿全文件的纪律：主密钥永不过桥
 *
 * 渲染进程只能拿到 `VaultStatus`（是否已初始化、是否解锁、加密分支数、
 * 会话剩余天数）。主密钥、分支密钥、恢复码熵都**只在主进程内存里**。
 * 界面需要判断「这格加密了没有」时，看的是密文前缀，不是密钥。
 *
 * ## 报错一律走 describeVaultError
 *
 * 界面上不出现 `unable to authenticate data` 这类原文（D31「报错必须说人话」）。
 * 每个 handler 都把异常转成 `{ ok: false, message, hint, code }`，
 * 而不是让 Electron 把原始栈序列化过去。
 */
import { ipcMain } from 'electron'
import { IPC, type VaultStatus, type UnlockResult, type InitializeResult, type VaultSimpleOk } from '../../shared/ipc'
import type { Vault } from '../crypto/vault'
import { describeVaultError, VaultError } from '../crypto/errors'
import type { VaultSessionStore } from '../vault/session'
import type { Database } from '../db/database'
import type { Repositories } from '../repos'

/** 迁移需要的东西：库句柄、仓储、源库路径、备份根 */
export interface MigrationContext {
  db: Database
  repos: Repositories
  dbPath: string
  backupsRoot: string
}

export interface VaultIpcOptions {
  /** 延迟取：数据库在 whenReady 之后才打开 */
  getVault: () => Vault | null
  getSession: () => VaultSessionStore | null
  /** 迁移上下文；不传 = 不支持迁移（如测试环境） */
  getMigrationContext?: () => MigrationContext | null
}

/** 统一把异常转成界面能直接显示的形状 */
function fail(err: unknown): { ok: false; code: string; message: string; hint: string } {
  const described = describeVaultError(err)
  const code = err instanceof VaultError ? err.code : 'INTERNAL'
  return { ok: false, code, message: described.message, hint: described.hint }
}

export function registerVaultIpc(options: VaultIpcOptions): void {
  const requireVault = (): Vault => {
    const vault = options.getVault()
    if (!vault) throw new VaultError('NO_KEY', '数据库还没打开，请稍后重试。')
    return vault
  }

  async function buildStatus(): Promise<VaultStatus> {
    const vault = options.getVault()
    if (!vault) {
      return {
        initialized: false,
        unlocked: false,
        encryptedBranchCount: 0,
        session: null,
        encryptionAvailable: true
      }
    }
    const initialized = await vault.isInitialized()
    const session = options.getSession()
    return {
      initialized,
      unlocked: vault.unlocked,
      encryptedBranchCount: vault.listEncryptedBranchIds().length,
      session: session ? await session.info() : null,
      encryptionAvailable: true
    }
  }

  ipcMain.handle(IPC.VAULT_STATUS, async () => buildStatus())

  /**
   * 首次设置主密码。
   * **返回值里带恢复码**——这是它唯一一次出现的地方，界面必须让用户抄下来。
   * 成功后立刻写会话（30 天免密），因为用户刚输完密码，不该马上再输一次。
   */
  ipcMain.handle(IPC.VAULT_INITIALIZE, async (_e, password: string) => {
    try {
      const vault = requireVault()
      const { recovery } = await vault.initialize(password)

      // 写会话；失败不影响设置成功（只是下次要再输密码）
      let sessionWarning: string | null = null
      try {
        const session = options.getSession()
        if (session) await session.save(vault.exportMasterKey())
      } catch (err) {
        sessionWarning = err instanceof Error ? err.message : '无法启用免密登录'
      }

      const result: InitializeResult = {
        ok: true,
        recovery,
        status: await buildStatus(),
        sessionWarning
      }
      return result
    } catch (err) {
      return fail(err)
    }
  })

  /** 用主密码解锁；成功后写 30 天会话 */
  ipcMain.handle(IPC.VAULT_UNLOCK, async (_e, password: string) => {
    try {
      const vault = requireVault()
      await vault.unlock(password)

      let sessionWarning: string | null = null
      try {
        const session = options.getSession()
        if (session) await session.save(vault.exportMasterKey())
      } catch (err) {
        sessionWarning = err instanceof Error ? err.message : '无法启用免密登录'
      }

      const result: UnlockResult = { ok: true, status: await buildStatus(), sessionWarning }
      return result
    } catch (err) {
      return fail(err)
    }
  })

  /** 用恢复码解锁（忘记密码时的路） */
  ipcMain.handle(IPC.VAULT_UNLOCK_RECOVERY, async (_e, code: string) => {
    try {
      const vault = requireVault()
      await vault.unlockWithRecoveryCode(code)

      let sessionWarning: string | null = null
      try {
        const session = options.getSession()
        if (session) await session.save(vault.exportMasterKey())
      } catch (err) {
        sessionWarning = err instanceof Error ? err.message : '无法启用免密登录'
      }

      const result: UnlockResult = { ok: true, status: await buildStatus(), sessionWarning }
      return result
    } catch (err) {
      return fail(err)
    }
  })

  /**
   * 锁定：清内存 + **删除会话文件**。
   * 只清内存的话，用户点了「锁定」重开应用又自动解开了，那是假锁定。
   */
  ipcMain.handle(IPC.VAULT_LOCK, async () => {
    // 锁定不该失败：清内存 + 删会话文件都是本地操作。
    // 真抛了说明是 bug，让它冒出来比吞掉更好——吞掉会让用户以为锁上了。
    const vault = options.getVault()
    vault?.lock()
    await options.getSession()?.clear()
    const ok: VaultSimpleOk = { ok: true, status: await buildStatus() }
    return ok
  })

  /** 改主密码：只重新包裹主密钥，不重加密数据 */
  ipcMain.handle(IPC.VAULT_CHANGE_PASSWORD, async (_e, payload: { oldPassword: string; newPassword: string }) => {
    const vault = requireVault()
    // 旧密码错是可预期的：转成说人话的错误抛出去，渲染进程 catch 后显示
    try {
      await vault.changePassword(payload.oldPassword, payload.newPassword)
    } catch (err) {
      const failure = fail(err)
      throw new Error(failure.message + ' ' + failure.hint)
    }
    const ok: VaultSimpleOk = { ok: true, status: await buildStatus() }
    return ok
  })

  /** 用恢复码重设主密码 */
  ipcMain.handle(IPC.VAULT_RESET_PASSWORD, async (_e, payload: { recovery: string; newPassword: string }) => {
    try {
      const vault = requireVault()
      await vault.resetPasswordWithRecoveryCode(payload.recovery, payload.newPassword)

      let sessionWarning: string | null = null
      try {
        const session = options.getSession()
        if (session) await session.save(vault.exportMasterKey())
      } catch (err) {
        sessionWarning = err instanceof Error ? err.message : '无法启用免密登录'
      }

      const result: UnlockResult = { ok: true, status: await buildStatus(), sessionWarning }
      return result
    } catch (err) {
      return fail(err)
    }
  })

  /**
   * 校验恢复码是否正确（不改任何东西）。
   * 用途：设置主密码后，界面要求用户「把恢复码重新输入一遍」来证明抄对了。
   * 这里只做解析+校验位检查，**不碰 vault.json**，所以输错不会造成任何后果。
   */
  ipcMain.handle(IPC.VAULT_VERIFY_RECOVERY, async (_e, code: string) => {
    try {
      const { parseRecoveryCode } = await import('../crypto/recovery')
      parseRecoveryCode(code)
      return { ok: true as const }
    } catch (err) {
      return fail(err)
    }
  })

  /**
   * 还有多少条存量明文没加密。
   * 界面上「设置完主密码 → 提示去迁移」靠它决定要不要显示入口。
   */
  ipcMain.handle(IPC.VAULT_PENDING_MIGRATION, async () => {
    const opts = options.getMigrationContext?.()
    if (!opts) return { count: 0 }
    return { count: countPending(opts.db) }
  })

  /**
   * 执行存量迁移（S8.4）。
   *
   * 这是本项目里唯一会**批量改写真实数据**的操作，所以：
   * - 必须已解锁（锁定下 seal 会抛错，报错会误导）
   * - 内部先备份并验证，任何一步失败都不删备份
   * - 结果是结构化的，界面据此显示「成功 / 失败 + 备份在哪」
   */
  ipcMain.handle(IPC.VAULT_MIGRATE, async () => {
    try {
      const vault = requireVault()
      const opts = options.getMigrationContext?.()
      if (!opts) return fail(new VaultError('NO_KEY', '数据库还没准备好。'))

      const { migrateToEncrypted } = await import('../vault/migrate')
      const result = await migrateToEncrypted({
        db: opts.db,
        repos: opts.repos,
        vault,
        dbPath: opts.dbPath,
        backupsRoot: opts.backupsRoot
      })

      return {
        ok: result.ok,
        migrated: result.migrated,
        alreadySealed: result.alreadySealed,
        failures: result.failures.map((f) => ({ entryId: f.entryId, problem: f.problem ?? '' })),
        backupDeleted: result.backupDeleted,
        backupPath: result.backup ? result.backup.dir : null,
        message: result.message
      }
    } catch (err) {
      return fail(err)
    }
  })
}

/**
 * 统计「加密分支里仍是明文」的条目数。
 * 只数 encrypted/strict 分支——普通分支本来就该是明文。
 */
function countPending(db: Database): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM entry e
         WHERE e.deleted_at IS NULL
           AND e.security IN ('encrypted','strict')
           AND e.title NOT LIKE 'sbenc:v1:%'`
    )
    .get<{ n: number }>()!
  return Number(row.n)
}
