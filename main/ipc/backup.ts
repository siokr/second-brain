/**
 * 备份 IPC（S10）：状态 / 存密码 / 改设置 / 立即备份 / 列表。
 *
 * ## 密码永不过桥
 *
 * 渲染进程可以**写**密码（用户输入），但永远**读不到**它。
 * `status()` 只回 `hasPassword` 布尔值。
 * 这是 D30（API key 同样处理）之外的第二次应用同一条规则：
 * 凭据只在主进程内存/加密存储里。
 */
import { dialog, ipcMain } from 'electron'
import { IPC, type BackupStatusPayload, type BackupEntryView, type BackupRunResult } from '../../shared/ipc'
import type { BackupConfigStore } from '../backup/config'
import { execute, lastBackupResult } from '../backup/scheduler'
import { listEncryptedBackups } from '../backup/encrypted'
import { VaultError } from '../crypto/errors'
import { RestoreSelectionStore, runRestoreSelection } from '../backup/restore-ui'

export interface BackupIpcOptions {
  getStore: () => BackupConfigStore | null
  getBackupsRoot: () => string
}

const restoreSelections = new RestoreSelectionStore()
const trackedRestoreOwners = new Set<number>()

function requireStore(options: BackupIpcOptions): BackupConfigStore {
  const store = options.getStore()
  if (!store) throw new VaultError('INTERNAL', '备份配置还没准备好。')
  return store
}

export function registerBackupIpc(options: BackupIpcOptions): void {
  ipcMain.handle(IPC.BACKUP_STATUS, async (): Promise<BackupStatusPayload> => {
    const store = options.getStore()
    if (!store) {
      return {
        ok: true,
        config: { enabled: true, hour: 3, keep: 7, lastBackupAt: null, lastError: null, hasPassword: false },
        last: null,
        backups: []
      }
    }
    const config = await store.status()
    const last = lastBackupResult()
    return {
      ok: true,
      config,
      last: last
        ? {
            ok: last.ok,
            message: last.message,
            file: last.file,
            trigger: last.trigger,
            at: Date.now()
          }
        : null,
      backups: listEncryptedBackups(options.getBackupsRoot())
    }
  })

  /** 保存备份密码。safeStorage 不可用时这里会抛，界面显示原因 */
  ipcMain.handle(IPC.BACKUP_SET_PASSWORD, async (_e, password: string) => {
    try {
      const store = requireStore(options)
      const trimmed = (password ?? '').trim()
      /* 长度检查在这一层：按钮 disabled 只是好意提醒，
       * 真正的约束必须在主进程——否则绕过界面就能设空密码。 */
      if (trimmed.length < 8) {
        return {
          ok: false as const,
          code: 'BAD_PASSWORD',
          message: '备份密码至少 8 位。',
          hint: '这个密码保护整个备份包，太短等于没加密。'
        }
      }
      await store.savePassword(trimmed)
      return { ok: true as const, config: await store.status() }
    } catch (err) {
      return {
        ok: false as const,
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : '保存备份密码失败。',
        hint: '系统安全存储不可用时无法启用定时备份，可以手动备份。'
      }
    }
  })

  /** 改设置（启停 / 时间点 / 保留份数） */
  ipcMain.handle(IPC.BACKUP_UPDATE, async (_e, patch: { enabled?: boolean; hour?: number; keep?: number }) => {
    try {
      const store = requireStore(options)
      const config = await store.update(patch ?? {})
      return { ok: true as const, config }
    } catch (err) {
      return {
        ok: false as const,
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : '更新备份设置失败。',
        hint: '稍后重试。'
      }
    }
  })

  /** 立即备份一次（不受时间点限制） */
  ipcMain.handle(IPC.BACKUP_RUN, async (): Promise<BackupRunResult> => {
    try {
      const store = requireStore(options)
      if (!(await store.readPassword())) {
        return {
          ok: false,
          code: 'NO_KEY',
          message: '还没有设置备份密码。',
          hint: '先设一个备份密码，才能生成加密备份。'
        }
      }
      const result = await execute('manual')
      if (!result) {
        return { ok: false, code: 'INTERNAL', message: '备份没有执行。', hint: '稍后重试。' }
      }

      /* 备份失败**也是一种执行结果**，不能和「没执行」混在一起：
       * 前者要显示失败原因（可能已经写出了包但要提醒用户别信它），
       * 后者只是没跑。所以失败走 `ok:true` 的结果分支 + verifyOk=false。 */
      if (!result.ok) {
        return {
          ok: true,
          message: result.message,
          file: result.file,
          verifyOk: false,
          verifyProblem: result.verify.problem ?? '未知原因'
        }
      }

      return {
        ok: true,
        message: result.message,
        file: result.file,
        verifyOk: result.verify.ok,
        verifyProblem: result.verify.problem
      }
    } catch (err) {
      return {
        ok: false,
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : '备份失败。',
        hint: '先确认磁盘空间，再重试。'
      }
    }
  })

  /** 清掉备份密码（用户想停用定时备份时） */
  ipcMain.handle(IPC.BACKUP_CLEAR_PASSWORD, async () => {
    try {
      await requireStore(options).clearPassword()
      return { ok: true as const }
    } catch (err) {
      return {
        ok: false as const,
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : '清除失败。',
        hint: '稍后重试。'
      }
    }
  })

  ipcMain.handle(IPC.BACKUP_RESTORE_PICK_PACKAGE, async (event) => {
    const picked = await dialog.showOpenDialog({
      title: '选择 Second Brain 加密备份',
      properties: ['openFile'],
      filters: [{ name: 'Second Brain 备份', extensions: ['sbbak'] }]
    })
    if (picked.canceled || !picked.filePaths[0]) return null
    const ownerId = event.sender.id
    if (!trackedRestoreOwners.has(ownerId)) {
      trackedRestoreOwners.add(ownerId)
      event.sender.once('destroyed', () => {
        trackedRestoreOwners.delete(ownerId)
        restoreSelections.clearOwner(ownerId)
      })
    }
    return restoreSelections.create(ownerId, picked.filePaths[0])
  })

  ipcMain.handle(IPC.BACKUP_RESTORE_PICK_PARENT, async (event, selectionToken: string) => {
    const picked = await dialog.showOpenDialog({ title: '选择隔离恢复位置', properties: ['openDirectory', 'createDirectory'] })
    if (picked.canceled || !picked.filePaths[0]) return null
    return { parentDir: restoreSelections.selectParent(event.sender.id, selectionToken, picked.filePaths[0]) }
  })

  ipcMain.handle(IPC.BACKUP_RESTORE_RUN, async (event, input) => runRestoreSelection(restoreSelections, event.sender.id, input))
}

export type { BackupEntryView }
