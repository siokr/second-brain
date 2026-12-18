import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S23D 统计界面断言的变异证明（真实 Electron 界面验收脚本必须变红）。
 * 每条变异：临时把旧行为放回源码 → `tsc -p tsconfig.verify.json` + `npm run build`
 * （必须成功，否则是构建问题不是界面断言）→ 跑 scripts/verify-s23d-stats-ui.mjs，
 * 必须非 0 且失败在预期的 AssertionError 名称上。
 * 每轮结束立刻按原始字节写回源码与六张证据图；最外层 finally 兜底，任何异常都不会留下被改文件。
 * 全程只走 verify 脚本自带的隔离 tmp 库/userData，不接触真实记忆库、附件或密钥。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const files = {
  panel: 'renderer/src/components/StatsPanel.vue',
  charts: 'renderer/src/components/StatsCharts.vue',
  view: 'renderer/src/lib/stats-view.ts'
}
const originals = Object.fromEntries(Object.entries(files).map(([key, relative]) => [key, readFileSync(join(root, relative))]))
const assetNames = ['s23d-stats-locked.jpg', 's23d-stats-paper.jpg', 's23d-stats-dark.jpg', 's23d-stats-narrow.jpg', 's23d-stats-empty.jpg', 's23d-stats-locked-empty.jpg']
const assets = assetNames.map((name) => ({
  name,
  path: join(root, 'docs', 'assets', name),
  bytes: readFileSync(join(root, 'docs', 'assets', name))
}))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const comspec = process.env.ComSpec || 'cmd.exe'
const run = (command, args, timeout) => spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function completed(result, label) {
  if (result.error || result.status === null || result.signal) {
    throw new Error(`${label} did not finish normally (error=${result.error?.message ?? ''}, signal=${result.signal ?? ''}, status=${result.status ?? 'null'}):\n${tail(`${result.stdout ?? ''}\n${result.stderr ?? ''}`)}`)
  }
  return result
}

function compile(label) {
  const tsc = completed(run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000), `${label}: tsc`)
  if (tsc.status !== 0) throw new Error(`${label}: tsc failed (build error, not a UI assertion):\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
  const build = completed(run(comspec, ['/d', '/s', '/c', 'npm run build'], 240000), `${label}: npm run build`)
  if (build.status !== 0) throw new Error(`${label}: npm run build failed (build error, not a UI assertion):\n${tail(`${build.stdout ?? ''}\n${build.stderr ?? ''}`)}`)
}

function verifyUi(label) {
  return completed(run(process.execPath, ['scripts/verify-s23d-stats-ui.mjs'], 240000), `${label}: verify UI`)
}

function restoreSources() {
  for (const [key, relative] of Object.entries(files)) writeFileSync(join(root, relative), originals[key])
}
function restoreAssets() {
  for (const asset of assets) writeFileSync(asset.path, asset.bytes)
}
function assertRestored() {
  for (const [key, relative] of Object.entries(files)) {
    assert.ok(readFileSync(join(root, relative)).equals(originals[key]), `${relative}: source bytes were not restored`)
  }
  for (const asset of assets) {
    assert.ok(readFileSync(asset.path).equals(asset.bytes), `docs/assets/${asset.name}: screenshot bytes were not restored`)
  }
}

const mutations = [
  {
    name: 'StatsCharts 锁定态月份标题改回「现存条目按录入月分布」（去掉 visibleOnly 分支）',
    file: 'charts',
    before: "const monthTitle = computed(() =>\n  visibleOnly.value ? '可见条目按录入月分布' : '现存条目按录入月分布'\n)",
    after: "const monthTitle = computed(() => '现存条目按录入月分布')",
    expect: /AssertionError \[ERR_ASSERTION\]: LOCKED_MONTH_TITLE/
  },
  {
    name: 'StatsPanel 锁定态总览标题改回「现存条目」（不写可见）',
    file: 'panel',
    before: "const overviewLabel = computed(() => (locked.value ? '可见条目' : '现存条目'))",
    after: "const overviewLabel = computed(() => '现存条目')",
    expect: /AssertionError \[ERR_ASSERTION\]: LOCKED_OVERVIEW_LABEL/
  },
  {
    name: 'StatsPanel 锁定态口径横幅不渲染（stats-locked-banner 的 v-if 改为 false）',
    file: 'panel',
    before: '<p v-if="snapshot.visibleOnly" class="banner locked" role="status" data-test="stats-locked-banner">',
    after: '<p v-if="false" class="banner locked" role="status" data-test="stats-locked-banner">',
    expect: /AssertionError \[ERR_ASSERTION\]: LOCKED_BANNER_LOCKED/
  },
  {
    name: 'StatsPanel 锁定态隐藏提示不渲染（stats-hidden-hint 的 v-if 改为 false）',
    file: 'panel',
    before: '<p v-if="snapshot.visibleOnly && snapshot.hasHidden" class="banner warn" data-test="stats-hidden-hint">',
    after: '<p v-if="false" class="banner warn" data-test="stats-hidden-hint">',
    expect: /AssertionError \[ERR_ASSERTION\]: LOCKED_HIDDEN_HINT/
  },
  {
    name: 'stats-view 不再给无记录月补 0（filled 恒 false）',
    file: 'view',
    before: 'const filled = totalMonths > 0 && totalMonths <= MAX_FILLED_MONTHS',
    after: 'const filled = false',
    expect: /AssertionError \[ERR_ASSERTION\]: LOCKED_MONTH_ROWS/
  },
  {
    name: 'StatsPanel 锁定态头部副标题改回固定「现存条目」',
    file: 'panel',
    before: '<span class="head-note">{{ locked ? \'可见条目\' : \'现存条目\' }}按录入月分布 · 角色占比 · 分支热度</span>',
    after: '<span class="head-note">现存条目按录入月分布 · 角色占比 · 分支热度</span>',
    expect: /AssertionError \[ERR_ASSERTION\]: LOCKED_HEAD_NOTE_VISIBLE/
  }
]

let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const source = originals[mutation.file].toString('utf8')
    const occurrences = source.split(mutation.before).length - 1
    assert.equal(occurrences, 1, `${mutation.name}: target must occur exactly once, found ${occurrences}`)
    const mutated = source.replace(mutation.before, mutation.after)
    assert.notEqual(mutated, source, `${mutation.name}: mutation must change the source`)
    const path = join(root, files[mutation.file])
    writeFileSync(path, mutated, 'utf8')
    try {
      const began = Date.now()
      compile(label)
      const result = verifyUi(label)
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: restored old behavior unexpectedly passed the UI verification`)
      assert.match(output, /AssertionError \[ERR_ASSERTION\]/, `${mutation.name}: failure must be a UI AssertionError, got:\n${tail(output)}`)
      assert.match(output, mutation.expect, `${mutation.name}: failed at the wrong UI assertion, expected ${mutation.expect}, got:\n${tail(output)}`)
      caught += 1
      const line = output.split(/\r?\n/).map((text) => text.trim()).find((text) => text.startsWith('AssertionError')) ?? ''
      console.log(`PASS ${label} [${mutation.name}] -> ${line} (exit ${result.status}, ${Math.round((Date.now() - began) / 1000)}s)`)
    } finally {
      restoreSources()
      restoreAssets()
    }
  }

  assertRestored()
  const label = 'restored green'
  compile(label)
  const green = verifyUi(label)
  restoreAssets()
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed the UI verification:\n${tail(greenOutput, 3000)}`)
  assert.match(greenOutput, /PASS s23d stats UI/, `restored UI verification did not print PASS:\n${tail(greenOutput, 3000)}`)
  assertRestored()
  console.log((green.stdout ?? '').trim())
  console.log(`PASS restored code: S23D stats UI verification green (${caught}/${mutations.length} mutations caught)`)
} finally {
  restoreSources()
  restoreAssets()
}
assertRestored()
