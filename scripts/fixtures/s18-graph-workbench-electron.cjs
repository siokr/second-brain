const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

app.whenReady().then(async () => {
  const renderer = process.argv.find(arg => arg.startsWith('--renderer='))?.slice('--renderer='.length) || '2d'
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  const resultFile = resultArg?.slice('--result-file='.length)
  const results = []
  const windows = []
  for (const width of renderer === '3d' ? [1200] : [1200, 900]) {
    const win = new BrowserWindow({
      show: false,
      width,
      height: 760,
      webPreferences: {
        contextIsolation: false,
        preload: join(__dirname, 's17-graph-ui-preload.cjs'),
        additionalArguments: renderer === '2d' ? ['--renderer=2d'] : []
      }
    })
    windows.push(win)
    await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
    setTimeout(() => { win.setPosition(-10000, -10000); win.show(); win.focus() }, 500)
    const result = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async (fn, timeout = 5000) => { const end = performance.now() + timeout; while (performance.now() < end) { const value = fn(); if (value) return value; await wait(25) } return null }
      const mustUntil = async (fn, check, timeout = 5000) => { const value = await until(fn, timeout); if (!value) throw new Error(check + ': timed out waiting for required visible UI'); return value }
      const visible = element => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden' && getComputedStyle(element).display !== 'none')
      const fixtureBridge = window.bridge
      window.bridge = new Proxy(fixtureBridge, { get(target, key) { if (key !== 'graphQuery') return target[key]; return async (...args) => { const result = await target[key](...args); if (!result.graph.nodes.some(node => node.id === 'entry:e1')) result.graph.nodes.push({ id: 'entry:e1', sourceId: 'e1', kind: 'entry', label: null, roleId: 'r1', locked: true, referenceCount: 1, branchId: 'b1', security: 'encrypted' }); result.graph.counts.lockedEntries = 1; return result } } })
      document.querySelector('[data-nav="graph"]')?.click()
      const branchLabel = await mustUntil(() => { const element = document.querySelector('[data-graph-node-id="branch:b1"]'); return visible(element) ? element : null }, 'CHECK_BRANCH_NODE_VISIBLE')
      ${renderer === '3d' ? "await mustUntil(() => { const canvas = document.querySelector('[data-test=\"force-graph-3d\"] canvas'); return canvas?.getContext('webgl2') ? canvas : null }, 'CHECK_REAL_3D_RENDERER', 15000)" : ''}
      const toolbar = await mustUntil(() => { const element = document.querySelector('[data-graph-toolbar]'); return visible(element) ? element : null }, 'CHECK_TOOLBAR_VISIBLE')
      const toolbarText = toolbar?.textContent || ''
      const settingsButton = await mustUntil(() => { const element = toolbar.querySelector('[data-action="open-settings"]'); return visible(element) ? element : null }, 'CHECK_SETTINGS_ACTION_VISIBLE')
      settingsButton.click()
      await wait(60)
      const tabs = [...document.querySelectorAll('[role="tab"]')]
      const selected = () => tabs.find(tab => tab.getAttribute('aria-selected') === 'true')?.textContent.trim()
      const settingsSelected = selected() === '显示设置'
      const persistedSettings = JSON.parse(localStorage.getItem('second-brain:graph-ui:v1') || '{}').workbenchTab === 'settings'
      const groupNames = [...document.querySelectorAll('[data-settings-group]')].map(item => item.getAttribute('data-settings-group'))
      const settingsTab = await mustUntil(() => { const element = tabs.find(tab => tab.textContent.includes('显示设置')); return visible(element) ? element : null }, 'CHECK_SETTINGS_TAB_VISIBLE')
      settingsTab.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' }))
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
          renderer: '${renderer}', inspectActions: false, toolbarText,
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
      branchLabel.click()
      const openBranch = await mustUntil(() => { const element = document.querySelector('#graph-panel-details [data-action="open-branch"]'); return visible(element) ? element : null }, 'CHECK_OPEN_BRANCH_ACTION_VISIBLE')
      const selectionOpensDetails = selected() === '节点详情'
      const detailPanel = await mustUntil(() => { const element = document.querySelector('#graph-panel-details'); return visible(element) ? element : null }, 'CHECK_DETAILS_PANEL_VISIBLE')
      const branchActions = [...(detailPanel?.querySelectorAll('[data-action]') || [])]
      const branchActionNames = branchActions.map(button => button.getAttribute('data-action'))
      const renderer3d = Boolean(document.querySelector('[data-test="force-graph-3d"]'))
      const secondaryActions = branchActions.filter(button => button.classList.contains('btn-secondary'))
      const primaryActions = branchActions.filter(button => button.classList.contains('btn-primary'))
      const styleOf = (button, check) => { if (!visible(button)) throw new Error(check + ': action missing or hidden before style inspection'); const style = getComputedStyle(button); return { focused: document.activeElement === button, focusMatch: button.matches(':focus'), inspector: Boolean(button.closest('.graph-inspector')), borderStyle: style.borderStyle, borderWidth: parseFloat(style.borderWidth), outlineStyle: style.outlineStyle, outlineWidth: parseFloat(style.outlineWidth), boxShadow: style.boxShadow, opacity: parseFloat(style.opacity) } }
      const secondaryNormalStyle = styleOf(secondaryActions[0], 'CHECK_SECONDARY_ACTION_VISIBLE')
      const primaryNormalStyle = styleOf(primaryActions[0], 'CHECK_PRIMARY_ACTION_VISIBLE')
      await wait(550)
      const focusSecondary = await mustUntil(() => { const action = detailPanel.querySelector('${renderer === '3d' ? '[data-action="toggle-pinned-position"]' : '[data-action="toggle-temporary-expansion"]'}'); return visible(action) ? action : null }, 'CHECK_${renderer === '3d' ? 'PIN_POSITION' : 'TEMPORARY_EXPANSION'}_VISIBLE')
      focusSecondary.focus()
      await wait(10)
      const focusedSecondary = await mustUntil(() => { const action = detailPanel.querySelector('${renderer === '3d' ? '[data-action="toggle-pinned-position"]' : '[data-action="toggle-temporary-expansion"]'}'); return visible(action) ? action : null }, 'CHECK_FOCUSED_SECONDARY_VISIBLE')
      const secondaryFocusStyle = styleOf(focusedSecondary, 'CHECK_FOCUSED_SECONDARY_STYLE')
      const focusedPrimary = await mustUntil(() => { const action = detailPanel.querySelector('[data-action="open-branch"]'); return visible(action) ? action : null }, 'CHECK_FOCUSED_PRIMARY_VISIBLE')
      focusedPrimary.focus()
      await wait(10)
      const primaryFocusStyle = styleOf(await mustUntil(() => { const action = detailPanel.querySelector('[data-action="open-branch"]'); return visible(action) ? action : null }, 'CHECK_PRIMARY_AFTER_FOCUS_VISIBLE'), 'CHECK_FOCUSED_PRIMARY_STYLE')
      const lockedLabel = await mustUntil(() => { const label = document.querySelector('[data-graph-node-id="entry:e1"]'); return visible(label) && label.textContent.includes('匿名加密条目') ? label : null }, 'CHECK_LOCKED_ENTRY_VISIBLE')
      if (lockedLabel) {
        const searchInput = await mustUntil(() => { const input = toolbar.querySelector('input[type="search"]'); return visible(input) ? input : null }, 'CHECK_SEARCH_INPUT_VISIBLE')
        searchInput.value = '匿名'
        searchInput.dispatchEvent(new Event('input', { bubbles: true }))
        await wait(20)
        for (let index = 0; index < 2; index += 1) searchInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }))
        searchInput.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
      }
      const disabledOpen = await mustUntil(() => { const action = detailPanel.querySelector('[data-action="open-entry"]'); return visible(action) ? action : null }, 'CHECK_DISABLED_OPEN_ENTRY_VISIBLE')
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
        renderer: '${renderer}', inspectActions: true,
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
