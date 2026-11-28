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
    setTimeout(() => { win.setPosition(-10000, -10000); win.show(); win.focus() }, 500)
    const result = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async (fn, timeout = 5000) => { const end = performance.now() + timeout; while (performance.now() < end) { const value = fn(); if (value) return value; await wait(25) } return null }
      const fixtureBridge = window.bridge
      window.bridge = new Proxy(fixtureBridge, { get(target, key) { if (key !== 'graphQuery') return target[key]; return async (...args) => { const result = await target[key](...args); if (!result.graph.nodes.some(node => node.id === 'entry:e1')) result.graph.nodes.push({ id: 'entry:e1', sourceId: 'e1', kind: 'entry', label: null, roleId: 'r1', locked: true, referenceCount: 1, branchId: 'b1', security: 'encrypted' }); result.graph.counts.lockedEntries = 1; return result } } })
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
      if (${width} === 900) {
        settingsButton?.click()
        await wait(20)
        const workspace = document.querySelector('[data-graph-workbench]')
        const canvas = document.querySelector('canvas')
        return {
          inspectActions: false, toolbarText,
          toolbarButtons: [...(toolbar?.querySelectorAll(':scope > button') || [])].map(button => button.textContent.trim()),
          settingsSelected, persistedSettings,
          tabs: tabs.map(tab => ({ text: tab.textContent.trim(), tabindex: tab.tabIndex, controls: tab.getAttribute('aria-controls') })),
          panels: [...document.querySelectorAll('[role="tabpanel"]')].map(panel => panel.id),
          groupNames, homeSelected, endSelected, leftSelected, rightSelected,
          settingsIntentLocked: selected() === '显示设置',
          workbenchWidth: workspace?.getBoundingClientRect().width || 0,
          canvasWidth: canvas?.getBoundingClientRect().width || 0,
          horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
        }
      }
      document.querySelector('[data-graph-node-id="branch:b1"]')?.click()
      await until(() => document.querySelector('#graph-panel-details [data-action="open-branch"]'))
      const selectionOpensDetails = selected() === '节点详情'
      const detailPanel = document.querySelector('#graph-panel-details')
      const branchActions = [...(detailPanel?.querySelectorAll('[data-action]') || [])]
      const branchActionNames = branchActions.map(button => button.getAttribute('data-action'))
      const renderer3d = Boolean(document.querySelector('[data-test="force-graph-3d"]'))
      const secondaryActions = branchActions.filter(button => button.classList.contains('btn-secondary'))
      const primaryActions = branchActions.filter(button => button.classList.contains('btn-primary'))
      const styleOf = button => { const style = getComputedStyle(button); return { focused: document.activeElement === button, focusMatch: button?.matches(':focus'), inspector: Boolean(button?.closest('.graph-inspector')), borderStyle: style.borderStyle, borderWidth: parseFloat(style.borderWidth), outlineStyle: style.outlineStyle, outlineWidth: parseFloat(style.outlineWidth), boxShadow: style.boxShadow, opacity: parseFloat(style.opacity) } }
      const secondaryNormalStyle = styleOf(secondaryActions[0])
      const primaryNormalStyle = styleOf(primaryActions[0])
      await wait(550)
      detailPanel?.querySelector('[data-action="toggle-temporary-expansion"]')?.focus()
      await wait(10)
      const focusedSecondary = detailPanel?.querySelector('[data-action="toggle-temporary-expansion"]')
      const secondaryFocusStyle = styleOf(focusedSecondary)
      const focusedPrimary = detailPanel?.querySelector('[data-action="open-branch"]')
      focusedPrimary?.focus()
      await wait(10)
      const primaryFocusStyle = styleOf(detailPanel?.querySelector('[data-action="open-branch"]'))
      const lockedLabel = await until(() => { const label = document.querySelector('[data-graph-node-id="entry:e1"]'); return label?.textContent.includes('匿名加密条目') ? label : null })
      if (lockedLabel) {
        const searchInput = toolbar?.querySelector('input[type="search"]')
        searchInput.value = '匿名'
        searchInput.dispatchEvent(new Event('input', { bubbles: true }))
        await wait(20)
        for (let index = 0; index < 2; index += 1) searchInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }))
        searchInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
      }
      await until(() => detailPanel?.querySelector('[data-action="open-entry"]'))
      const disabledOpen = detailPanel?.querySelector('[data-action="open-entry"]')
      const navBeforeDisabledClick = document.querySelector('[data-nav="graph"]')?.getAttribute('aria-current')
      disabledOpen?.click()
      await wait(20)
      const disabledOpenResult = {
        disabled: disabledOpen?.disabled === true,
        opacity: disabledOpen ? parseFloat(getComputedStyle(disabledOpen).opacity) : 1,
        stayedOnGraph: navBeforeDisabledClick === 'page' && document.querySelector('[data-nav="graph"]')?.getAttribute('aria-current') === 'page'
      }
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
        inspectActions: true,
        toolbarText,
        toolbarButtons: [...(toolbar?.querySelectorAll(':scope > button') || [])].map(button => button.textContent.trim()),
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
        branchActionNames,
        renderer3d,
        secondaryActionCount: secondaryActions.length,
        primaryActionCount: primaryActions.length,
        secondaryNormalStyle,
        primaryNormalStyle,
        secondaryFocusStyle,
        primaryFocusStyle,
        disabledOpenResult,
        settingsIntentLocked,
        workbenchWidth: workspaceRect?.width || 0,
        canvasWidth: canvasRect?.width || 0,
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
      }
    })()`)
    results.push({ width, ...result })
    win.hide()
  }
  if (resultFile) writeFileSync(resultFile, JSON.stringify(results))
  for (const win of windows) win.destroy()
  process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
