/**
 * 主进程与渲染进程共享的常量与类型。
 * 规则：这里只放"两端都要知道"的东西，不放任何业务逻辑。
 * 数据通道见 shared/ipc.ts。
 */

export const APP_NAME = 'Second Brain'
export const APP_ID = 'com.siokr.secondbrain'
export const APP_STAGE = 'S16 · 工作台体验与一致性收尾'

export interface AppInfo {
  name: string
  version: string
  stage: string
  electron: string
  chrome: string
  node: string
  platform: string
  isDev: boolean
  /** 真源库位置，界面上直接显示，省得用户找不到数据 */
  databasePath: string
}
