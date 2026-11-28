const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

app.whenReady().then(async () => {
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  const resultFile = resultArg?.slice('--result-file='.length)
  const results = []
  const windows = []
  for (const width of [1200, 900]) {
    const win = new BrowserWindow({
      show: false,
      width,
      height: 760,
      webPreferences: {
        contextIsolation: false,
        preload: join(__dirname, 's17-graph-ui-preload.cjs'),
        additionalArguments: ['--renderer=2d']
      }
    })
    windows.push(win)
    await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
    const result = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async (fn, timeout = 5000) => { const end = performance.now() + timeout; while (performance.now() < end) { const value = fn(); if (value) return value; await wait(25) } return null }
      document.querySelector('[data-nav="graph"]')?.click()
      await until(() => document.querySelector('[data-graph-node-id="branch:b1"]'))
      const toolbar = document.querySelector('[data-graph-toolbar]')
      const toolbarText = toolbar?.textContent || ''
      const settingsButton = toolbar?.querySelector('[data-action="open-settings"]')
      settingsButton?.click()
      await wait(60)
      const tabs = [...document.querySelectorAll('[role="tab"]')]
      const selected = () => tabs.find(tab => tab.getAttribute('aria-selected') === 'true')?.textContent.trim()
      const settingsSelected = selected() === '显示设置'
      const persistedSettings = JSON.parse(localStorage.getItem('second-brain:graph-ui:v1') || '{}').workbenchTab === 'settings'
      const groupNames = [...document.querySelectorAll('[data-settings-group]')].map(item => item.getAttribute('data-settings-group'))
      const settingsTab = tabs.find(tab => tab.textContent.includes('显示设置'))
      settingsTab?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' }))
      await wait(20)
      const homeSelected = selected() === '节点详情' && document.activeElement?.textContent.includes('节点详情')
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' }))
      await wait(20)
      const endSelected = selected() === '显示设置' && document.activeElement?.textContent.includes('显示设置')
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }))
      await wait(20)
      const leftSelected = selected() === '节点详情'
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }))
      await wait(20)
      const rightSelected = selected() === '显示设置'
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' }))
      await wait(20)
      document.querySelector('[data-graph-node-id="branch:b1"]')?.click()
      await wait(30)
      const selectionOpensDetails = selected() === '节点详情'
      settingsButton?.click()
      await wait(20)
      document.querySelector('[data-graph-node-id="entry:e2"]')?.click()
      await wait(30)
      const settingsIntentLocked = selected() === '显示设置'
      const workspace = document.querySelector('[data-graph-workbench]')
      const canvas = document.querySelector('canvas')
      const workspaceRect = workspace?.getBoundingClientRect()
      const canvasRect = canvas?.getBoundingClientRect()
      return {
        toolbarText,
        toolbarButtons: [...(toolbar?.querySelectorAll('button') || [])].map(button => button.textContent.trim()),
        settingsSelected,
        persistedSettings,
        tabs: tabs.map(tab => ({ text: tab.textContent.trim(), tabindex: tab.tabIndex, controls: tab.getAttribute('aria-controls') })),
        panels: [...document.querySelectorAll('[role="tabpanel"]')].map(panel => panel.id),
        groupNames,
        homeSelected,
        endSelected,
        leftSelected,
        rightSelected,
        selectionOpensDetails,
        settingsIntentLocked,
        workbenchWidth: workspaceRect?.width || 0,
        canvasWidth: canvasRect?.width || 0,
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
      }
    })()`)
    results.push({ width, ...result })
  }
  if (resultFile) writeFileSync(resultFile, JSON.stringify(results))
  for (const win of windows) win.destroy()
  process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
