import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const resultDir = mkdtempSync(join(tmpdir(), 's18-graph-workbench-'))
const resultFile = join(resultDir, 'result.json')
const electronEnv = { ...process.env }
delete electronEnv.ELECTRON_RUN_AS_NODE
const probe = spawnSync(electron, ['scripts/fixtures/s18-graph-workbench-app', '--no-sandbox', `--result-file=${resultFile}`], {
  encoding: 'utf8', timeout: 60000, env: electronEnv
})
assert.equal(probe.status, 0, `CHECK_ELECTRON: ${probe.stderr || probe.stdout}`)
const actual = JSON.parse(readFileSync(resultFile, 'utf8'))
rmSync(resultDir, { recursive: true, force: true })

for (const result of actual) {
  assert.match(result.toolbarText, /关系视图\s*\d+ 点 · \d+ 线/, `CHECK_COMPACT_TOOLBAR_${result.width}: title and readonly counts must remain`)
  assert.deepEqual(result.toolbarButtons, ['刷新', '显示设置'], `CHECK_COMPACT_TOOLBAR_${result.width}: only refresh and settings are direct toolbar buttons`)
  assert.equal(result.settingsSelected && result.persistedSettings, true, 'CHECK_SETTINGS_PERSISTENCE: explicit settings intent must persist')
  assert.deepEqual(result.tabs.map(tab => tab.text), ['节点详情', '显示设置'], 'CHECK_TABS: workbench must expose two tabs')
  assert.ok(result.tabs.every(tab => tab.controls), 'CHECK_TABS_ARIA: each tab must control a panel')
  assert.equal(result.tabs.filter(tab => tab.tabindex === 0).length, 1, 'CHECK_ROVING_TABINDEX: exactly one tab must be tabbable')
  assert.equal(result.panels.length, 2, 'CHECK_TABPANELS: both tabs need real tabpanels')
  assert.deepEqual(result.groupNames, ['scope', 'layout', 'nodes', 'edges', 'canvas', 'maintenance'], 'CHECK_SETTINGS_GROUPS: settings must have six explicit groups')
  assert.equal(result.homeSelected, true, 'CHECK_TAB_KEYS: Home must focus and select the first tab')
  assert.equal(result.endSelected && result.leftSelected && result.rightSelected, true, 'CHECK_TAB_KEYS: End, Left, and Right must move focus and selection')
  assert.equal(result.selectionOpensDetails, true, 'CHECK_SELECTION_DETAILS: selection may reveal details before settings is locked')
  assert.equal(result.settingsIntentLocked, true, 'CHECK_SETTINGS_INTENT: canvas selection must not steal an explicitly opened settings tab')
  assert.ok(result.workbenchWidth > 0 && result.canvasWidth >= 360, `CHECK_LAYOUT_${result.width}: workbench must not hide the graph canvas`)
  assert.equal(result.horizontalOverflow, false, `CHECK_LAYOUT_${result.width}: page must not horizontally overflow`)
}
console.log('PASS s18 graph workbench Electron probe', actual)
