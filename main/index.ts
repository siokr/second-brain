import { app, BrowserWindow, ipcMain, Menu, safeStorage, shell } from 'electron'
import { join } from 'node:path'
import { APP_ID, APP_NAME, APP_STAGE, type AppInfo } from '../shared/app-info'
import { IPC } from '../shared/ipc'
import { openAppDatabase, type AppDatabase } from './db/index'
import { registerDataIpc } from './ipc/data'
import { registerAiIpc } from './ipc/ai'
import { registerImportIpc } from './ipc/import'
import { createImportStore } from './import/store'
import { AiConfigStore } from './ai/config'

/** electron-vite 在 dev 模式下注入；打包后为空。 */
const DEV_SERVER_URL = process.env['ELECTRON_RENDERER_URL']
const isDev = !app.isPackaged

/**
 * 演示 / 测试用的独立数据目录。设了就只读写这个目录，
 * 不碰真实记忆库（默认在 userData 下）。
 */
const userDataOverride = process.env['SECOND_BRAIN_USER_DATA']
if (userDataOverride) app.setPath('userData', userDataOverride)

/**
 * 应急开关：某些机器上 GPU 子进程起不来（安全软件 / 驱动 / 受限目录），
 * Chromium 会直接 FATAL 退出。置 SECOND_BRAIN_DISABLE_GPU=1 改用软件渲染，
 * 牺牲一点图形性能，换取能正常打开窗口。
 */
const disableGpu = process.env['SECOND_BRAIN_DISABLE_GPU'] === '1'
if (disableGpu) app.disableHardwareAcceleration()

let mainWindow: BrowserWindow | null = null
let database: AppDatabase | null = null
let databasePath = ''
let attachmentsRoot = ''

/** 真源库放在 userData 下；具体路径由 OS 决定，不进 Git（.gitignore 已挡住 *.db）。 */
function openDatabase(): void {
  const base = app.getPath('userData')
  databasePath = join(base, 'second-brain.db')
  attachmentsRoot = join(base, 'attachments')

  try {
    database = openAppDatabase(databasePath)
    console.log(`[db] ${databasePath} · schema v${database.migration.to}`)
    console.log(`[attachments] ${attachmentsRoot}`)
  } catch (err) {
    // 打不开库不应让窗口起不来；错误要写清楚，别静默吞掉
    console.error('[db] 打开或迁移失败', err)
  }
}

function registerIpc(): void {
  ipcMain.handle(
    IPC.APP_INFO,
    (): AppInfo => ({
      name: APP_NAME,
      version: app.getVersion(),
      stage: APP_STAGE,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      isDev,
      databasePath
    })
  )

  registerDataIpc({
    getRepos: () => database?.repos ?? null,
    attachmentsRoot
  })

  registerAiIpc({
    getRepos: () => database?.repos ?? null,
    store: new AiConfigStore(app.getPath('userData'), safeStorage)
  })

  registerImportIpc({
    getRepos: () => database?.repos ?? null,
    store: new AiConfigStore(app.getPath('userData'), safeStorage),
    jobStore: createImportStore(join(app.getPath('userData'), 'import-job.json')),
    attachmentsRoot
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0e1013',
    title: APP_NAME,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // 安全基线：渲染进程拿不到 Node，一切能力只能通过 preload 显式暴露
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  // 外链交给系统浏览器；应用内不开新窗口、不跳转
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (DEV_SERVER_URL && url.startsWith(DEV_SERVER_URL)) return
    event.preventDefault()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  if (DEV_SERVER_URL) {
    void mainWindow.loadURL(DEV_SERVER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// 单实例：第二次启动直接聚焦已有窗口，避免两个进程写同一个数据库
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  void app.whenReady().then(() => {
    app.setAppUserModelId(APP_ID)
    Menu.setApplicationMenu(null)
    openDatabase()
    registerIpc()
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('will-quit', () => {
    database?.close()
    database = null
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
