import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const resultDir = mkdtempSync(join(tmpdir(), 's18-graph-workbench-'))
const electronEnv = { ...process.env }
delete electronEnv.ELECTRON_RUN_AS_NODE
const actual = []
const scenarios = [{ renderer: '2d', width: 1200, height: 760 }, { renderer: '2d', width: 900, height: 320 }, { renderer: '2d', width: 900, height: 240 }, { renderer: '3d', width: 1200, height: 760 }]
try {
  for (const { renderer, width, height } of scenarios) {
    const resultFile = join(resultDir, `${renderer}-${width}-${height}.json`)
    const probe = spawnSync(electron, ['scripts/fixtures/s18-graph-workbench-app', '--no-sandbox', `--renderer=${renderer}`, `--width=${width}`, `--height=${height}`, `--result-file=${resultFile}`], {
      encoding: 'utf8', timeout: 90000, env: electronEnv
    })
    assert.equal(probe.status, 0, `CHECK_ELECTRON_${renderer.toUpperCase()}_${width}: ${probe.stderr || probe.stdout}`)
    actual.push(...JSON.parse(readFileSync(resultFile, 'utf8')))
  }
} finally {
  rmSync(resultDir, { recursive: true, force: true })
}

assert.ok(actual.some(result => result.renderer === '2d' && result.width === 1200 && result.inspectActions), 'CHECK_REAL_2D_SCENARIO: standard verification must exercise 2D inspector actions')
assert.ok(actual.some(result => result.renderer === '2d' && result.width === 900 && !result.inspectActions), 'CHECK_2D_RESPONSIVE_SCENARIO: standard verification must exercise the 900px layout')
assert.ok(actual.some(result => result.renderer === '3d' && result.width === 1200 && result.inspectActions && result.renderer3d), 'CHECK_REAL_3D_SCENARIO: standard verification must exercise a real WebGL 3D inspector')

for (const result of actual) {
  assert.match(result.toolbarText, /关系视图\s*\d+ 点 · \d+ 线/, `CHECK_COMPACT_TOOLBAR_${result.width}: title and readonly counts must remain`)
  assert.deepEqual(result.toolbarButtons, ['刷新', '显示设置'], `CHECK_COMPACT_TOOLBAR_${result.width}: only refresh and settings are direct toolbar buttons`)
  assert.equal(result.refreshBorder.style, 'solid', 'CHECK_REFRESH_BORDER: refresh must use a solid neutral boundary')
  assert.ok(result.refreshBorder.width > 0, 'CHECK_REFRESH_BORDER: refresh boundary must be visible')
  assert.equal(result.settingsSelected && result.persistedSettings, true, 'CHECK_SETTINGS_PERSISTENCE: explicit settings intent must persist')
  assert.deepEqual(result.tabs.map(tab => tab.text), ['节点详情', '显示设置'], 'CHECK_TABS: workbench must expose two tabs')
  assert.ok(result.tabs.every(tab => tab.controls), 'CHECK_TABS_ARIA: each tab must control a panel')
  assert.equal(result.tabs.filter(tab => tab.tabindex === 0).length, 1, 'CHECK_ROVING_TABINDEX: exactly one tab must be tabbable')
  assert.equal(result.panels.length, 2, 'CHECK_TABPANELS: both tabs need real tabpanels')
  assert.deepEqual(result.groupNames, ['scope', 'layout', 'nodes', 'edges', 'canvas', 'maintenance'], 'CHECK_SETTINGS_GROUPS: settings must have six explicit groups')
  assert.deepEqual(result.canvasAppearanceOptions, ['深色', '纸张'], 'CHECK_CANVAS_APPEARANCE_OPTIONS: canvas background popover must show every option')
  assert.deepEqual(result.canvasContrastOptions, ['均衡', '高对比'], 'CHECK_CANVAS_CONTRAST_OPTIONS: canvas contrast popover must show every option')
  for (const [name, evidence] of Object.entries(result.canvasSelectVisibility)) {
    assert.equal(evidence.fullyVisible, true, `CHECK_POPOVER_VIEWPORT_${name.toUpperCase()}_${result.height}: popover must stay inside the viewport`)
    assert.equal(evidence.visibleOptions, evidence.values.length, `CHECK_POPOVER_OPTIONS_VISIBLE_${name.toUpperCase()}_${result.height}: every option must be visibly reachable without clipping`)
    assert.equal(evidence.clicked, true, `CHECK_POPOVER_OPTION_CLICK_${name.toUpperCase()}_${result.height}: the last visible option must be clickable`)
  }
  for (const [name, evidence] of Object.entries(result.selectVisibility)) {
    assert.equal(evidence.fullyVisible, true, `CHECK_ALL_SELECT_VIEWPORT_${name}_${result.height}: every SelectField popover must stay inside the viewport`)
    assert.equal(evidence.visibleOptions, evidence.values.length, `CHECK_ALL_SELECT_OPTIONS_VISIBLE_${name}_${result.height}: every option must be visible in the short-window matrix`)
  }
  assert.deepEqual(result.maintenanceActionNames, ['relayout', 'clear-positions'], 'CHECK_MAINTENANCE_ACTIONS: maintenance actions need stable data-action names')
  assert.equal(result.maintenanceBorder.style, 'solid', 'CHECK_MAINTENANCE_BORDER: maintenance group must have a solid boundary')
  assert.ok(result.maintenanceBorder.width > 0, 'CHECK_MAINTENANCE_BORDER: maintenance group boundary must be visible')
  assert.equal(result.clearBorder.style, 'solid', 'CHECK_CLEAR_BORDER: destructive clear action must use a solid boundary')
  assert.ok(result.clearBorder.width > 0 && result.clearBorder.color === result.clearBorder.textColor, 'CHECK_CLEAR_BORDER: destructive clear action must use a visible danger-colored text and border')
  if (result.renderer === '3d') assert.equal((result.maintenanceFocusStyle.outlineStyle !== 'none' && result.maintenanceFocusStyle.outlineWidth > 0) || result.maintenanceFocusStyle.boxShadow !== 'none', true, 'CHECK_MAINTENANCE_FOCUS: enabled keyboard focus must be visible')
  assert.deepEqual(result.maintenanceDisabled, result.renderer === '3d' ? [false, false] : [false, true], 'CHECK_MAINTENANCE_DISABLED: 2D relayout must remain available while persistent-position clearing stays 3D-only')
  assert.equal(result.maintenanceLoadingDisabled, true, 'CHECK_MAINTENANCE_LOADING_DISABLED: maintenance actions must prevent duplicate work while loading')
  assert.equal(result.clearCancelCalls, 0, 'CHECK_CLEAR_CANCEL: cancelled confirmation must not call IPC')
  assert.equal(result.clearAcceptCalls, result.renderer === '3d' ? 2 : 0, 'CHECK_CLEAR_ACCEPT: each distinct accepted confirmation must call IPC once when available')
  if (result.renderer === '3d') {
    assert.deepEqual(result.clearSerialized, { clearPendingDisabled: true, confirmCalls: 1, ipcCalls: 1, loadingText: '清除中…' }, 'CHECK_CLEAR_SERIALIZED: a pending clear must disable maintenance actions and ignore repeated pointer or keyboard activation')
    assert.equal(result.clearRejectRecovered, true, 'CHECK_CLEAR_REJECT_RECOVERY: rejected clear must restore enabled maintenance actions and preserve the error banner')
  }
  assert.equal(result.homeSelected, true, 'CHECK_TAB_KEYS: Home must focus and select the first tab')
  assert.equal(result.endSelected && result.leftSelected && result.rightSelected, true, 'CHECK_TAB_KEYS: End, Left, and Right must move focus and selection')
  if (result.inspectActions) {
    assert.equal(result.selectionOpensDetails, true, 'CHECK_SELECTION_DETAILS: selection may reveal details before settings is locked')
    const expectedBranchActions = ['toggle-temporary-expansion', 'toggle-pinned-expansion', ...(result.renderer3d ? ['toggle-pinned-position'] : []), 'open-branch']
    assert.deepEqual(result.branchActionNames, expectedBranchActions, 'CHECK_INSPECTOR_ACTIONS: branch detail must expose every available action with stable data-action names, including position pinning in 3D')
    assert.equal(result.secondaryActionCount, result.renderer3d ? 3 : 2, 'CHECK_INSPECTOR_SECONDARY: every available branch state operation must use a secondary button')
    assert.equal(result.primaryActionCount, 1, 'CHECK_INSPECTOR_PRIMARY: opening the branch must be the only primary detail action')
    for (const [name, style] of [['secondary', result.secondaryNormalStyle], ['primary', result.primaryNormalStyle]]) {
      assert.equal(style.borderStyle, 'solid', `CHECK_INSPECTOR_${name.toUpperCase()}_BORDER: normal border must be solid`)
      assert.ok(style.borderWidth > 0, `CHECK_INSPECTOR_${name.toUpperCase()}_BORDER: normal border must be visible`)
    }
    for (const [name, style] of [['secondary', result.secondaryFocusStyle], ['primary', result.primaryFocusStyle]]) {
      const visibleFocus = (style.outlineStyle !== 'none' && style.outlineWidth > 0) || style.boxShadow !== 'none'
      assert.equal(visibleFocus, true, `CHECK_INSPECTOR_${name.toUpperCase()}_FOCUS: keyboard focus must remain visibly distinguishable (${JSON.stringify(style)})`)
    }
    assert.deepEqual(result.disabledOpenResult, { disabled: true, opacity: 0.4, stayedOnGraph: true }, 'CHECK_INSPECTOR_DISABLED_OPEN: locked entry action must be disabled, visibly muted, and inert')
    if (result.renderer === '3d') {
      assert.ok(result.branchActionNames.includes('toggle-pinned-position'), 'CHECK_3D_PIN_POSITION_ACTION: real 3D inspector must expose position pinning')
      assert.ok(result.secondaryActionCount >= 3, 'CHECK_3D_PIN_POSITION_SECONDARY: position pinning must use secondary hierarchy')
      assert.equal(result.secondaryNormalStyle.borderStyle, 'solid', 'CHECK_3D_PIN_POSITION_BORDER: position pinning must have a solid normal border')
      assert.ok(result.secondaryNormalStyle.borderWidth > 0, 'CHECK_3D_PIN_POSITION_BORDER: position pinning border must be visible')
      const visible3dFocus = (result.secondaryFocusStyle.outlineStyle !== 'none' && result.secondaryFocusStyle.outlineWidth > 0) || result.secondaryFocusStyle.boxShadow !== 'none'
      assert.equal(visible3dFocus, true, 'CHECK_3D_PIN_POSITION_FOCUS: position pinning must have visible focus feedback')
    }
  }
  assert.equal(result.settingsSelectionChanged, true, `CHECK_SETTINGS_REAL_SELECTION: the settings-intent probe must perform a real node selection and observe aria-selected change (${JSON.stringify({ before: result.selectionBeforeSettings, after: result.selectedNodeAfterSettingsSelection })})`)
  assert.equal(result.settingsIntentLocked, true, 'CHECK_SETTINGS_INTENT: canvas selection must not steal an explicitly opened settings tab')
  assert.ok(result.workbenchWidth > 0 && result.canvasWidth >= 360, `CHECK_LAYOUT_${result.width}: workbench must not hide the graph canvas`)
  assert.equal(result.horizontalOverflow, false, `CHECK_LAYOUT_${result.width}: page must not horizontally overflow`)
}
console.log('PASS s18 graph workbench Electron probe', actual)
