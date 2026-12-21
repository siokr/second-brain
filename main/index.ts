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
import { MirrorConfigStore } from './mirror/config'
import { configureMirror, scheduleMirrorSync, syncNow } from './mirror/scheduler'
import { registerMirrorIpc } from './ipc/mirror'
import { registerVaultIpc } from './ipc/vault'
import { registerExportIpc } from './ipc/export'
import { Vault } from './crypto/vault'
import { VaultStore } from './crypto/store'
import { VaultSessionStore } from './vault/session'
import { lazyEntryCrypto } from './vault/entry-crypto'
import { BackupConfigStore } from './backup/config'
import {
  configureBackup,
  startBackupScheduler,
  stopBackupScheduler,
  backupBeforeQuit
} from './backup/scheduler'
import { registerBackupIpc } from './ipc/backup'
import { bindQaWindow } from './ipc/qa'
import { registerSearchIpc } from './ipc/search'
import { createLocalEmbedder, createOfflineEmbedder } from './search/local-embedder'
import { registerGraphIpc } from './ipc/graph'
import { registerStatsIpc } from './ipc/stats'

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
let aiStore: AiConfigStore
let clearQa: (() => void) | undefined
let database: AppDatabase | null = null
let databasePath = ''
let attachmentsRoot = ''
let mirrorStore: MirrorConfigStore | null = null
let vault: Vault | null = null
let vaultSession: VaultSessionStore | null = null
let backupStore: BackupConfigStore | null = null
/** 本地语义嵌入器（S24）：懒创建；模型在第一次 embed 时才动态加载/下载。 */
function modelCacheDir(): string {
  return process.env['SECOND_BRAIN_MODEL_CACHE'] || join(app.getPath('userData'), 'models')
}

let localEmbedder: ReturnType<typeof createLocalEmbedder> | null = null

function getLocalEmbedder() {
  if (!localEmbedder) {
    /* 模型缓存默认放 userData/models；验收/演示可用环境变量指向已有缓存，不碰真实库 */
    localEmbedder = createLocalEmbedder(modelCacheDir())
  }
  return localEmbedder
}

/**
 * 镜像根目录默认值：
 * - 开发态放在项目目录下的 `记忆库/`（用户 2026-11-02 指定），已被 .gitignore 挡住
 * - 打包后放到「文档/Second Brain/记忆库」，不再往安装目录里写
 */
function defaultMirrorRoot(): string {
  // 用了独立数据目录（演示/测试）就跟着它走，避免和真实镜像互相删文件
  if (userDataOverride) return join(app.getPath('userData'), '记忆库')
  return app.isPackaged
    ? join(app.getPath('documents'), 'Second Brain', '记忆库')
    : join(app.getAppPath(), '记忆库')
}

/**
 * 写入后清除问答来源，镜像同步保留原有通道和 2 秒去抖。
 * 在注册 IPC 之前包一层，省得每个 handler 里手写一遍。
 */
const WRITE_CHANNELS = new Set<string>([
  'data:roles:create',
  'data:branches:create',
  'data:branches:rename',
  'data:branches:move',
  'data:branches:remove',
  'data:entries:create',
  'data:entries:update',
  'data:entries:remove',
  'data:templates:create',
  'data:templates:update',
  'data:templates:merge',
  'data:templates:remove',
  'data:attachments:add',
  'data:refs:add',
  'data:refs:set-weight',
  'data:refs:remove',
  'ai:apply',
  'import:confirm'
])

function wrapIpcForChanges(): void {
  const raw = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, listener: (...args: never[]) => unknown) => {
    return raw(channel, async (event, ...args) => {
      if (channel === IPC.VAULT_LOCK || channel === IPC.AI_SAVE_CONFIG) clearQa?.()
      const result = await (listener as (...params: unknown[]) => unknown)(event, ...args)
      if (WRITE_CHANNELS.has(channel) || channel === IPC.ENTRIES_HISTORY_RESTORE || channel === IPC.VAULT_MIGRATE || channel === IPC.AI_SAVE_CONFIG) {
        clearQa?.()
      }
      if (WRITE_CHANNELS.has(channel)) scheduleMirrorSync()
      return result
    })
  }) as typeof ipcMain.handle
}

/** 真源库放在 userData 下；具体路径由 OS 决定，不进 Git（.gitignore 已挡住 *.db）。 */
function openDatabase(): void {
  const base = app.getPath('userData')
  databasePath = join(base, 'second-brain.db')
  attachmentsRoot = join(base, 'attachments')

  try {
    /* 适配器先建：它内部是懒取 `vault` 的，所以能在 vault 之前构造。
     * 加密层的接线必须在仓储创建时就定下来，之后不能换。 */
    const entryCrypto = lazyEntryCrypto(() => vault)

    database = openAppDatabase(databasePath, { crypto: entryCrypto })
    console.log(`[db] ${databasePath} · schema v${database.migration.to}`)
    console.log(`[attachments] ${attachmentsRoot}`)

    /* 备份配置（S10）：先于保险库初始化，因为 configureBackup 只记依赖不读数据 */
    backupStore = new BackupConfigStore(base, safeStorage)
    configureBackup({
      getDb: () => database?.db ?? null,
      getDbPath: () => (database ? databasePath : null),
      /* vault.json 必须一起备份，否则加密分支永远解不开（D31 记录的缺口） */
      getVaultMetaPath: () => join(base, 'vault.json'),
      getBackupsRoot: () => join(base, 'backups'),
      getAttachmentsRoot: () => attachmentsRoot,
      store: backupStore,
      getSchemaVersion: () => database?.migration.to ?? 0,
      appVersion: app.getVersion()
    })

    /* 保险库：主密钥只在主进程内存里。启动时尝试从 30 天会话恢复；
     * 恢复失败（过期 / 换机器 / 文件坏了）就保持锁定，不阻塞启动。 */
    vaultSession = new VaultSessionStore(base, safeStorage)
    vault = new Vault(new VaultStore(base), database.db)
    void vaultSession
      .restore()
      .then((masterKey) => {
        if (!masterKey) return
        vault?.adoptMasterKey(masterKey)
        masterKey.fill(0)
        console.log('[vault] 已从 30 天会话恢复解锁状态')
      })
      .catch((err) => {
        console.warn('[vault] 会话恢复失败，保持锁定', err)
      })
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
    isVaultLocked: () => Boolean(vault && !vault.unlocked),
    attachmentsRoot
  })

  aiStore = new AiConfigStore(app.getPath('userData'), safeStorage)
  registerAiIpc({
    getRepos: () => database?.repos ?? null,
    store: aiStore
  })

  registerImportIpc({
    getRepos: () => database?.repos ?? null,
    store: aiStore,
    jobStore: createImportStore(join(app.getPath('userData'), 'import-job.json')),
    attachmentsRoot
  })

  mirrorStore = new MirrorConfigStore(app.getPath('userData'), defaultMirrorRoot())
  configureMirror({
    getRepos: () => database?.repos ?? null,
    attachmentsRoot,
    getRoot: async () => (await mirrorStore!.load()).root,
    isLocked: () => Boolean(vault && !vault.unlocked),
    onSynced: (result) => {
      void mirrorStore?.save({ lastSyncAt: result.at })
      console.log(`[mirror] 可见 ${result.visibleEntries} 条 · 写 ${result.filesWritten} · 删 ${result.filesRemoved}${result.hasHidden ? ' · 有占位' : ''} → ${result.root}`)
    }
  })

  registerMirrorIpc({
    store: mirrorStore,
    onRootChanged: () => scheduleMirrorSync(0),
    isLocked: () => Boolean(vault && !vault.unlocked)
  })

  /* 保险库（S8.3）。延迟取 vault：它在 openDatabase 里才创建，
   * 而 registerIpc 可能早于它被调用（打开库失败时 vault 为 null）。 */
  registerSearchIpc({
    getRepos: () => database?.repos ?? null,
    /* 只报告状态，不要求解锁：锁定时加密分支会被跳过并只给布尔缺口 */
    isVaultLocked: () => Boolean(vault && !vault.unlocked),
    getDb: () => database?.db ?? null,
    /* 只在第一次语义检索时构造；模型加载/下载也推迟到第一次 embed */
    lockEpoch: () => vault?.lockEpoch ?? 0,
    getEmbedder: getLocalEmbedder
  })

  registerBackupIpc({
    getStore: () => backupStore,
    getBackupsRoot: () => join(app.getPath('userData'), 'backups')
  })

  /* 关系视图（S12）：只读。锁定时节点照画，只是引用连线上没有标题 */
  registerGraphIpc({
    getRepos: () => database?.repos ?? null,
    isVaultLocked: () => Boolean(vault && !vault.unlocked)
  })

  /* 统计（S23C）：本地只读聚合，锁定时主进程直接给可见口径（D51） */
  registerStatsIpc({
    getRepos: () => database?.repos ?? null,
    isVaultLocked: () => Boolean(vault && !vault.unlocked)
  })

  registerExportIpc({
    getContext: () =>
      database
        ? {
            db: database.db,
            repos: database.repos,
            dbPath: databasePath,
            backupsRoot: join(app.getPath('userData'), 'backups'),
            unlocked: Boolean(vault?.unlocked)
          }
        : null
  })

  registerVaultIpc({
    getVault: () => vault,
    getSession: () => vaultSession,
    /* 迁移需要库句柄、仓储、源库路径、备份根。
     * 备份根放在 userData 下与库同级：重装应用、库被覆盖时备份仍在。 */
    getMigrationContext: () =>
      database
        ? {
            db: database.db,
            repos: database.repos,
            dbPath: databasePath,
            backupsRoot: join(app.getPath('userData'), 'backups')
          }
        : null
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
    backgroundColor: '#f2f3f5', // 与渲染器首帧的纸白底色一致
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

  clearQa = bindQaWindow(mainWindow.webContents, {
    offlineModel: createOfflineEmbedder(modelCacheDir()),
    downloadModel: () => getLocalEmbedder().prepare(),
    getAiStatus: () => aiStore.status(),
    transport: { readApiKey: () => aiStore.readApiKey() },
    getRepos: () => database?.repos ?? null,
    getDb: () => database?.db ?? null,
    isVaultLocked: () => !vault?.unlocked,
    lockEpoch: () => vault?.lockEpoch ?? 0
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
    clearQa = undefined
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
    wrapIpcForChanges()
    registerIpc()
    createWindow()

    // 启动时先跑一次全量同步，把上次没写完的补齐
    void syncNow()

    /* 定时备份（S10）：每 10 分钟检查一次「今天该不该备份」。
     * 启动时立刻检查一次——应用可能关了很久，那次备份要补上。 */
    startBackupScheduler()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  /**
   * 退出前补备份（S10，用户定的 A+B 方案的 B）。
   *
   * 为什么必须 `preventDefault`：`createEncryptedBackup` 是异步的，
   * 直接放行的话 Electron 会在备份写完之前就退出，留下半个包。
   * 所以要拦下、等它完成、再真正 quit。
   *
   * 为什么要超时：备份不能卡住用户关窗口。
   * 60 秒还没完成就放弃（那次备份记为进行中，下次启动会补）。
   *
   * 顺序：备份必须在 `will-quit` 关数据库**之前**。
   * 反过来关库了就没法 VACUUM INTO 了。
   */
  let quitAfterBackup = false
  let backupInFlight = false
  app.on('before-quit', (event) => {
    if (quitAfterBackup) return
    if (!backupStore) return

    event.preventDefault()
    if (backupInFlight) return
    backupInFlight = true
    stopBackupScheduler()

    const timeout = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), 60_000)
    })

    void Promise.race([backupBeforeQuit(), timeout])
      .then((result) => {
        if (result) {
          console.log(`[backup] 退出前备份：${result.ok ? '成功' : '失败'} · ${result.message}`)
        }
      })
      .catch((err) => {
        console.warn('[backup] 退出前备份出错', err)
      })
      .finally(() => {
        quitAfterBackup = true
        app.quit()
      })
  })

  app.on('will-quit', () => {
    stopBackupScheduler()
    database?.close()
    database = null
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
