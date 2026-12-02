const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const { bounded, closeWindow, wait } = require('./electron-window-utils.cjs')

app.whenReady().then(async () => {
  const renderer = process.argv.find(arg => arg.startsWith('--renderer='))?.slice('--renderer='.length) || '2d'
  const width = Number(process.argv.find(arg => arg.startsWith('--width='))?.slice('--width='.length) || 1200)
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  const resultFile = resultArg?.slice('--result-file='.length)
  const results = []
  for (const scenarioWidth of [width]) {
    const win = new BrowserWindow({
      show: false,
      width: scenarioWidth,
      height: 760,
      webPreferences: {
        contextIsolation: false,
        backgroundThrottling: false,
        preload: join(__dirname, 's17-graph-ui-preload.cjs'),
        additionalArguments: renderer === '2d' ? ['--renderer=2d'] : []
      }
    })
    try {
      const readyToShow = new Promise(resolve => win.once('ready-to-show', resolve))
      await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
      await bounded(readyToShow, 5000, 'CHECK_READY_TO_SHOW')
      win.show()
      win.focus()
      const result = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async (fn, timeout = 5000) => { const end = performance.now() + timeout; while (performance.now() < end) { const value = fn(); if (value) return value; await wait(25) } return null }
      const mustUntil = async (fn, check, timeout = 5000) => { const value = await until(fn, timeout); if (!value) throw new Error(check + ': timed out waiting for required visible UI; graphLabels=' + document.querySelectorAll('[data-graph-node-id]').length + '; errors=' + JSON.stringify(window.__errors || []) + '; body=' + document.body.textContent.slice(0, 240)); return value }
      const visible = element => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden' && getComputedStyle(element).display !== 'none')
      const selectBranchFromListbox = () => { const option = document.getElementById('graph-option-branch:b1') || document.getElementById('graph-3d-option-branch:b1'); const listbox = option?.closest('[role="listbox"]'); listbox?.focus(); listbox?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' })); for (let index = 1; index < Number(option?.getAttribute('aria-posinset')); index += 1) listbox?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })) }
      await mustUntil(() => document.readyState === 'complete', 'CHECK_DOCUMENT_COMPLETE')
      await mustUntil(() => { const root = document.querySelector('#app'); return visible(root) ? root : null }, 'CHECK_APP_ROOT_VISIBLE')
      const graphNav = await mustUntil(() => { const nav = document.querySelector('[data-nav="graph"]'); return visible(nav) ? nav : null }, 'CHECK_GRAPH_NAV_VISIBLE', 10000)
      const fixtureBridge = window.bridge
      window.bridge = new Proxy(fixtureBridge, { get(target, key) { if (key !== 'graphQuery') return target[key]; return async (...args) => { const result = await target[key](...args); if (!result.graph.nodes.some(node => node.id === 'entry:e1')) result.graph.nodes.push({ id: 'entry:e1', sourceId: 'e1', kind: 'entry', label: null, roleId: 'r1', locked: true, referenceCount: 1, branchId: 'b1', security: 'encrypted' }); result.graph.counts.lockedEntries = 1; return result } } })
      graphNav.click()
      await wait(100)
      window.dispatchEvent(new Event('resize'))
      const branchNode = await mustUntil(() => {
        const label = document.querySelector('[data-graph-node-id="branch:b1"]')
        const option = document.getElementById('graph-option-branch:b1') || document.getElementById('graph-3d-option-branch:b1')
        return visible(label) ? label : option
      }, 'CHECK_BRANCH_NODE_READY', 15000)
      ${renderer === '3d' ? "await mustUntil(() => { const canvas = document.querySelector('[data-test=\"force-graph-3d\"] canvas'); return canvas?.getContext('webgl2') ? canvas : null }, 'CHECK_REAL_3D_RENDERER', 15000)" : ''}
      const toolbar = await mustUntil(() => { const element = document.querySelector('[data-graph-toolbar]'); return visible(element) ? element : null }, 'CHECK_TOOLBAR_VISIBLE')
      const toolbarText = toolbar?.textContent || ''
      const settingsButton = await mustUntil(() => { const element = toolbar.querySelector('[data-action="open-settings"]'); return visible(element) ? element : null }, 'CHECK_SETTINGS_ACTION_VISIBLE')
      const refreshButton = await mustUntil(() => { const element = toolbar.querySelector('[data-action="refresh"]'); return visible(element) ? element : null }, 'CHECK_REFRESH_ACTION_VISIBLE')
      const refreshStyle = getComputedStyle(refreshButton)
      const refreshBorder = { style: refreshStyle.borderStyle, width: parseFloat(refreshStyle.borderWidth) }
      settingsButton.click()
      await wait(60)
      const tabs = [...document.querySelectorAll('[role="tab"]')]
      const selected = () => tabs.find(tab => tab.getAttribute('aria-selected') === 'true')?.textContent.trim()
      const settingsSelected = selected() === '显示设置'
      const persistedSettings = JSON.parse(localStorage.getItem('second-brain:graph-ui:v1') || '{}').workbenchTab === 'settings'
      const groupNames = [...document.querySelectorAll('[data-settings-group]')].map(item => item.getAttribute('data-settings-group'))
      const maintenance = await mustUntil(() => { const element = document.querySelector('[data-settings-group="maintenance"]'); return visible(element) ? element : null }, 'CHECK_MAINTENANCE_VISIBLE')
      const maintenanceActions = [...maintenance.querySelectorAll(':scope > button')]
      const maintenanceActionNames = maintenanceActions.map(button => button.getAttribute('data-action'))
      const maintenanceStyle = getComputedStyle(maintenance)
      const maintenanceBorder = { style: maintenanceStyle.borderStyle, width: parseFloat(maintenanceStyle.borderWidth) }
      const maintenanceButtonStyle = button => { const style = getComputedStyle(button); return { borderStyle: style.borderStyle, borderWidth: parseFloat(style.borderWidth), outlineStyle: style.outlineStyle, outlineWidth: parseFloat(style.outlineWidth), boxShadow: style.boxShadow } }
      const relayoutAction = maintenance.querySelector('[data-action="relayout"]')
      const clearAction = maintenance.querySelector('[data-action="clear-positions"]')
      const clearStyle = getComputedStyle(clearAction)
      const clearBorder = { style: clearStyle.borderStyle, width: parseFloat(clearStyle.borderWidth), color: clearStyle.borderColor, textColor: clearStyle.color }
      relayoutAction.focus()
      const maintenanceFocusStyle = maintenanceButtonStyle(relayoutAction)
      const callsOf = name => window.__calls.filter(call => call[0] === name).length
      const clearCallsBefore = callsOf('graphClearPositions')
      let confirmCalls = 0
      window.confirm = () => false
      clearAction.click()
      await wait(20)
      const clearCancelCalls = callsOf('graphClearPositions') - clearCallsBefore
      if (${renderer === '3d'}) {
        window.__deferPosition('clear')
        window.confirm = () => { confirmCalls += 1; return true }
        clearAction.click()
        await mustUntil(() => callsOf('graphClearPositions') === clearCallsBefore + 1, 'CHECK_CLEAR_ACCEPT_IPC')
        const clearPendingDisabled = clearAction.disabled && relayoutAction.disabled
        clearAction.click()
        clearAction.focus()
        clearAction.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
        clearAction.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter' }))
        clearAction.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' }))
        clearAction.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ' ' }))
        await wait(30)
        window.__clearSerialized = { clearPendingDisabled, confirmCalls, ipcCalls: callsOf('graphClearPositions') - clearCallsBefore, loadingText: clearAction.textContent.trim() }
        window.__releasePosition('clear')
        await mustUntil(() => !clearAction.disabled, 'CHECK_CLEAR_BUSY_RELEASED')

        window.__deferPosition('clear')
        clearAction.click()
        await mustUntil(() => callsOf('graphClearPositions') === clearCallsBefore + 2, 'CHECK_CLEAR_REJECT_IPC')
        window.__releasePosition('clear', { throw: true })
        await mustUntil(() => !clearAction.disabled, 'CHECK_CLEAR_REJECT_BUSY_RELEASED')
        window.__clearRejectRecovered = !clearAction.disabled && document.body.textContent.includes('清除固定位置失败，请重试。')
      }
      const clearAcceptCalls = callsOf('graphClearPositions') - clearCallsBefore
      window.__deferGraphQuery()
      relayoutAction.click()
      await wait(20)
      const maintenanceLoadingDisabled = relayoutAction.disabled && clearAction.disabled
      window.__releaseGraphQuery()
      await wait(30)
      const maintenanceDisabled = maintenanceActions.map(button => button.disabled)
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
        selectBranchFromListbox()
        await wait(20)
        const settingsSelectionChanged = document.querySelector('[role="option"][aria-selected="true"]')?.id.includes('branch:b1') === true
        const workspace = document.querySelector('[data-graph-workbench]')
        const canvas = document.querySelector('canvas')
        return {
          renderer: '${renderer}', inspectActions: false, toolbarText,
          toolbarButtons: [...(toolbar?.querySelectorAll(':scope > button') || [])].map(button => button.textContent.trim()),
          settingsSelected, persistedSettings,
          tabs: tabs.map(tab => ({ text: tab.textContent.trim(), tabindex: tab.tabIndex, controls: tab.getAttribute('aria-controls') })),
          panels: [...document.querySelectorAll('[role="tabpanel"]')].map(panel => panel.id),
          groupNames, refreshBorder, clearBorder, maintenanceActionNames, maintenanceBorder, maintenanceFocusStyle, maintenanceDisabled, maintenanceLoadingDisabled, clearCancelCalls, clearAcceptCalls, clearSerialized: window.__clearSerialized || null, clearRejectRecovered: window.__clearRejectRecovered || false, homeSelected, endSelected, leftSelected, rightSelected,
          settingsIntentLocked: selected() === '显示设置', settingsSelectionChanged,
          workbenchWidth: workspace?.getBoundingClientRect().width || 0,
          canvasWidth: canvas?.getBoundingClientRect().width || 0,
          horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
        }
      }
      if (branchNode.matches('[data-graph-node-id]')) branchNode.click()
      else {
        const listbox = branchNode.closest('[role="listbox"]')
        listbox.focus()
        listbox.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' }))
        for (let index = 1; index < Number(branchNode.getAttribute('aria-posinset')); index += 1) listbox.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }))
      }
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
      const lockedNode = await mustUntil(() => {
        const label = document.querySelector('[data-graph-node-id="entry:e1"]')
        const option = document.getElementById('graph-option-entry:e1') || document.getElementById('graph-3d-option-entry:e1')
        return visible(label) && label.textContent.includes('匿名加密条目') ? label : option?.textContent.includes('匿名加密条目') ? option : null
      }, 'CHECK_LOCKED_ENTRY_READY', 15000)
      if (lockedNode) {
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
      const selectedGraphNode = () => document.querySelector('.force-graph [role="option"][aria-selected="true"], [data-test="force-graph-3d"] [role="option"][aria-selected="true"]')?.id || document.querySelector('[data-graph-node-id].selected')?.getAttribute('data-graph-node-id') || ''
      const selectionBeforeSettings = detailPanel.textContent.includes('匿名加密条目') ? 'entry:e1' : selectedGraphNode()
      settingsButton?.click()
      await wait(20)
      selectBranchFromListbox()
      await wait(30)
      const settingsIntentLocked = selected() === '显示设置'
      const selectedNodeAfterSettingsSelection = selectedGraphNode()
      const settingsSelectionChanged = selectionBeforeSettings.includes('entry:e1') && selectedNodeAfterSettingsSelection.includes('branch:b1')
      const workspace = document.querySelector('[data-graph-workbench]')
      const canvas = document.querySelector('canvas')
      const workspaceRect = workspace?.getBoundingClientRect()
      const canvasRect = canvas?.getBoundingClientRect()
      return {
        renderer: '${renderer}', inspectActions: true,
        toolbarText,
        toolbarButtons: [...(toolbar?.querySelectorAll(':scope > button') || [])].map(button => button.textContent.trim()),
        refreshBorder,
        settingsSelected,
        persistedSettings,
        tabs: tabs.map(tab => ({ text: tab.textContent.trim(), tabindex: tab.tabIndex, controls: tab.getAttribute('aria-controls') })),
        panels: [...document.querySelectorAll('[role="tabpanel"]')].map(panel => panel.id),
        groupNames,
        clearBorder,
        maintenanceActionNames,
        maintenanceBorder,
        maintenanceFocusStyle,
        maintenanceDisabled,
        maintenanceLoadingDisabled,
        clearCancelCalls,
        clearAcceptCalls,
        clearSerialized: window.__clearSerialized || null,
        clearRejectRecovered: window.__clearRejectRecovered || false,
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
        settingsSelectionChanged,
        selectionBeforeSettings,
        selectedNodeAfterSettingsSelection,
        workbenchWidth: workspaceRect?.width || 0,
        canvasWidth: canvasRect?.width || 0,
        horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
      }
      })()`)
      results.push({ width: scenarioWidth, ...result })
    } finally {
      await closeWindow(win)
    }
  }
  if (resultFile) writeFileSync(resultFile, JSON.stringify(results))
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
