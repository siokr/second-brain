import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type BridgeApi } from '../shared/ipc'

/**
 * 渲染进程能力的唯一入口。
 * 只暴露"具体函数"，绝不暴露 ipcRenderer 本身。
 */
const bridge: BridgeApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.APP_INFO),

  listRoles: () => ipcRenderer.invoke(IPC.ROLES_LIST),
  createRole: (input) => ipcRenderer.invoke(IPC.ROLES_CREATE, input),

  listBranches: (roleId) => ipcRenderer.invoke(IPC.BRANCHES_LIST, roleId),
  createBranch: (input) => ipcRenderer.invoke(IPC.BRANCHES_CREATE, input),

  createEntry: (input) => ipcRenderer.invoke(IPC.ENTRIES_CREATE, input),
  listEntries: (branchId) => ipcRenderer.invoke(IPC.ENTRIES_LIST, branchId),

  addAttachment: (input) => ipcRenderer.invoke(IPC.ATTACHMENTS_ADD, input),
  listAttachments: (entryId) => ipcRenderer.invoke(IPC.ATTACHMENTS_LIST, entryId),

  touchVisit: (target, id) => ipcRenderer.invoke(IPC.WEIGHTS_TOUCH, target, id)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('bridge', bridge)
} else {
  // 正常不会走到这里（contextIsolation 恒为 true），仅作兜底
  ;(globalThis as unknown as { bridge: BridgeApi }).bridge = bridge
}
