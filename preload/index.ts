import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type AppInfo, type BridgeApi } from '../shared/app-info'

/**
 * 渲染进程能力的唯一入口。
 * 只暴露"具体函数"，绝不暴露 ipcRenderer 本身。
 */
const bridge: BridgeApi = {
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC.APP_INFO)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('bridge', bridge)
} else {
  // 正常不会走到这里（contextIsolation 恒为 true），仅作兜底
  ;(globalThis as unknown as { bridge: BridgeApi }).bridge = bridge
}
