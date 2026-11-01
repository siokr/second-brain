/**
 * 主进程与渲染进程共享的常量与类型。
 * 规则：这里只放"两端都要知道"的东西，不放任何业务逻辑。
 */

export const APP_NAME = 'Second Brain'
export const APP_ID = 'com.siokr.secondbrain'
export const APP_STAGE = 'S0 · 工程骨架'

/** IPC 通道名统一在这里登记，避免两端写错字符串。 */
export const IPC = {
  APP_INFO: 'app:get-info'
} as const

export interface AppInfo {
  name: string
  version: string
  stage: string
  electron: string
  chrome: string
  node: string
  platform: string
  isDev: boolean
}

/** preload 通过 contextBridge 暴露给渲染进程的接口。 */
export interface BridgeApi {
  getAppInfo(): Promise<AppInfo>
}
