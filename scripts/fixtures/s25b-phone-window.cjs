'use strict'
/*
 * S25B 手机只读包界面验收用的最小 Electron 主进程：只开一个手机视口大小的窗口，
 * 加载 seed 生成的 phone.html（file://），不带 preload、不连数据库。
 * 让真实 Chromium 在 390×844 / mobile 下渲染手机只读包，用 CDP 读 DOM 与截图。
 */
const { app, BrowserWindow } = require('electron')
const { pathToFileURL } = require('node:url')

if (!app.requestSingleInstanceLock()) app.quit()

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 390,
    height: 844,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f2f3f5',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  win.once('ready-to-show', () => win.show())
  void win.loadURL(pathToFileURL(process.env.S25B_PHONE_HTML).href)
})

app.on('window-all-closed', () => app.quit())
