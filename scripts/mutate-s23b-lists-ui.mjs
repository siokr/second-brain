import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S23B 列表 / 旁支 / 详情锁定投影：真实 Electron 界面断言的变异证明。
 * 每条变异：临时把旧行为放回源码 → `tsc -p tsconfig.verify.json` + `npm run build`（必须成功，
 * 否则是构建问题不是界面断言）→ 跑 scripts/verify-s23b-lists-ui.mjs，必须非 0 且失败在预期的
 * AssertionError 名称（BP_LOCKED_READY / BP_TOPBAR_VISIBLE / SIDE_VISIBLE_COUNT / LOCK_CLEARS_EDITOR）。
 * 每轮结束立刻按原始字节写回源码与两张证据截图；最外层 finally 兜底，任何异常都不会留下被改文件。
 * 全程只走 verify 脚本自带的隔离临时 userData/数据库，不接触真实记忆库、附件或密钥。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const files = {
  app: 'renderer/src/App.vue',
  list: 'renderer/src/components/EntryList.vue',
  detail: 'renderer/src/components/DetailPane.vue'
}
const originals = Object.fromEntries(Object.entries(files).map(([key, relative]) => [key, readFileSync(join(root, relative))]))
const assets = ['s23b-locked-entry-list.jpg', 's23b-locked-side-list.jpg'].map((name) => ({
  name,
  path: join(root, 'docs', 'assets', name),
  bytes: readFileSync(join(root, 'docs', 'assets', name))
}))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const comspec = process.env.ComSpec || 'cmd.exe'
const run = (command, args, timeout) => spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true })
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
  return completed(run(process.execPath, ['scripts/verify-s23b-lists-ui.mjs'], 180000), `${label}: verify UI`)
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
    name: 'EntryList 卡片视图锁定占位不渲染（v-if="hasLocked" → false）',
    file: 'list',
    before: '<p v-if="hasLocked" class="empty locked-placeholder">解锁后可见</p>',
    after: '<p v-if="false" class="empty locked-placeholder">解锁后可见</p>',
    expect: /AssertionError \[ERR_ASSERTION\]: BP_LOCKED_READY/
  },
  {
    name: 'App 传给 EntryList 的 :has-locked 断开（entriesHaveLocked && false）',
    file: 'app',
    before: ':has-locked="entriesHaveLocked" :visible-only="vaultLocked"',
    after: ':has-locked="entriesHaveLocked && false" :visible-only="vaultLocked"',
    expect: /AssertionError \[ERR_ASSERTION\]: BP_LOCKED_READY/
  },
  {
    name: 'EntryList 锁定计数不标“可见”（去掉 visibleOnly 前缀）',
    file: 'list',
    before: `<span class="count status-text">{{ visibleOnly ? '可见 ' : '' }}{{ entries.length }} 条</span>`,
    after: `<span class="count status-text">{{ entries.length }} 条</span>`,
    expect: /AssertionError \[ERR_ASSERTION\]: BP_LOCKED_READY/
  },
  {
    name: 'App 顶栏锁定计数不标“可见”（去掉 vaultLocked 前缀）',
    file: 'app',
    before: `· {{ vaultLocked ? '可见 ' : '' }}{{ entries.length }} 条`,
    after: `· {{ entries.length }} 条`,
    expect: /AssertionError \[ERR_ASSERTION\]: BP_TOPBAR_VISIBLE/
  },
  {
    name: 'DetailPane 旁支锁定占位不渲染（v-if="sideHaveLocked" → false）',
    file: 'detail',
    before: '<p v-if="sideHaveLocked" class="empty locked-placeholder">解锁后可见</p>',
    after: '<p v-if="false" class="empty locked-placeholder">解锁后可见</p>',
    expect: /AssertionError \[ERR_ASSERTION\]: SIDE_VISIBLE_COUNT/
  },
  {
    name: 'App 传给 DetailPane 的 :side-have-locked 断开（sideHaveLocked && false）',
    file: 'app',
    before: ':side-have-locked :visible-only="vaultLocked"',
    after: ':side-have-locked="sideHaveLocked && false" :visible-only="vaultLocked"',
    expect: /AssertionError \[ERR_ASSERTION\]: SIDE_VISIBLE_COUNT/
  },
  {
    name: 'DetailPane 旁支锁定计数不标“可见”（去掉 visibleOnly 前缀）',
    file: 'detail',
    before: `<span class="mono">{{ visibleOnly ? '可见 ' : '' }}{{ sideEntries.length }}</span>`,
    after: `<span class="mono">{{ sideEntries.length }}</span>`,
    expect: /AssertionError \[ERR_ASSERTION\]: SIDE_VISIBLE_COUNT/
  },
  {
    name: 'App onVaultChanged 未锁→已锁不清理编辑器（取反 wasLocked 条件）',
    file: 'app',
    before: 'if (!wasLocked && vaultLocked.value) resetEditorForRole()',
    after: 'if (wasLocked && vaultLocked.value) resetEditorForRole()',
    expect: /AssertionError \[ERR_ASSERTION\]: LOCK_CLEARS_EDITOR/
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
      compile(label)
      const result = verifyUi(label)
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: restored old behavior unexpectedly passed the UI verification`)
      assert.match(output, /AssertionError \[ERR_ASSERTION\]/, `${mutation.name}: failure must be a UI AssertionError, got:\n${tail(output)}`)
      assert.match(output, mutation.expect, `${mutation.name}: failed at the wrong UI assertion, expected ${mutation.expect}, got:\n${tail(output)}`)
      caught += 1
      const line = output.split(/\r?\n/).map((text) => text.trim()).find((text) => text.startsWith('AssertionError')) ?? ''
      console.log(`PASS ${label} [${mutation.name}] -> ${line} (exit ${result.status})`)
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
  assert.match(greenOutput, /PASS s23b lists\/side locked UI/, `restored UI verification did not print PASS:\n${tail(greenOutput, 3000)}`)
  assertRestored()
  console.log((green.stdout ?? '').trim())
  console.log(`PASS restored code: S23B lists/side locked UI verification green (${caught}/${mutations.length} mutations caught)`)
} finally {
  restoreSources()
  restoreAssets()
}
assertRestored()
