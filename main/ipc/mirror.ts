/**
 * 镜像相关的 IPC（S5）：状态 / 立即同步 / 选目录。
 */
import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { MirrorConfigStore } from '../mirror/config'
import { mirrorStatusResult, syncNow } from '../mirror/scheduler'

export interface MirrorIpcOptions {
  store: MirrorConfigStore
  /** 换目录后通知调度层（它缓存的是 getRoot 回调） */
  onRootChanged?: () => void
  /** 保险库当前锁没锁：锁定状态一变，上次同步结果就不能再显示（D51） */
  isLocked?: () => boolean
}

export function registerMirrorIpc(options: MirrorIpcOptions): void {
  const { store } = options

  ipcMain.handle('mirror:status', async () => {
    const config = await store.load()
    return {
      root: config.root,
      lastSyncAt: config.lastSyncAt,
      result: await mirrorStatusResult(options.isLocked)
    }
  })

  ipcMain.handle('mirror:sync-now', async () => {
    const result = await syncNow()
    if (result) await store.save({ lastSyncAt: result.at })
    return result
  })

  ipcMain.handle('mirror:choose-root', async () => {
    const parent = BrowserWindow.getFocusedWindow() ?? undefined
    const picked = await dialog.showOpenDialog(parent as BrowserWindow, {
      title: '选择只读镜像的存放目录',
      properties: ['openDirectory', 'createDirectory']
    })
    if (picked.canceled || !picked.filePaths[0]) return null
    const root = picked.filePaths[0]
    const saved = await store.save({ root })
    options.onRootChanged?.()
    await syncNow()
    return saved.root
  })
}
