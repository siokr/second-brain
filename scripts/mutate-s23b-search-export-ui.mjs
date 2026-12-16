import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S23B 搜索 / 导出提示的界面变异证明（第三片）。
 * 每条变异：把旧行为放回渲染层 → `tsc -p tsconfig.verify.json` + `npm run build`（必须成功，
 * 否则是构建问题不是界面断言）→ 跑 scripts/verify-s23b-search-export-ui.mjs，
 * 必须非 0，且失败在预期的 AssertionError 名称（SEARCH_RESULT / export message / EXPORT_LOCK_WARN ...）。
 * 每轮结束立刻按原始字节写回源码与两张证据截图；最外层 finally 兜底。
 * 全程只走验收脚本自建的隔离临时 userData，不接触真实记忆库、附件或密钥。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const files = {
  search: 'renderer/src/components/SearchPanel.vue',
  export: 'renderer/src/components/ExportPanel.vue'
}
const originals = Object.fromEntries(Object.entries(files).map(([key, relative]) => [key, readFileSync(join(root, relative))]))
const assets = ['s23b-locked-search.jpg', 's23b-locked-export.jpg'].map((name) => ({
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
  return completed(run(process.execPath, ['scripts/verify-s23b-search-export-ui.mjs'], 240000), `${label}: verify UI`)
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
    /* 用「条件取反」而不是 `false`：vue-tsc 靠 v-if 收窄 result，写死 false 会变成类型错误而非界面断言 */
    name: '搜索面板不渲染「结果不完整」黄条（v-if="!result.complete" → result.complete）',
    file: 'search',
    before: '<p v-if="!result.complete" class="warn-box">',
    after: '<p v-if="result.complete" class="warn-box">',
    expect: /AssertionError \[ERR_ASSERTION\]: SEARCH_RESULT/
  },
  {
    name: '搜索面板提示里补回分支数（拼上 hits.length 个分支）',
    file: 'search',
    before: '搜索了 {{ result.scanned }} 条',
    after: '搜索了 {{ result.scanned }} 条，{{ result.hits.length }} 个分支',
    expect: /AssertionError \[ERR_ASSERTION\]: search stats/
  },
  {
    name: '导出面板不渲染锁定提示（v-if="vaultLocked" → !vaultLocked）',
    file: 'export',
    before: '<p v-if="vaultLocked" class="warn-box">',
    after: '<p v-if="!vaultLocked" class="warn-box">',
    expect: /AssertionError \[ERR_ASSERTION\]: EXPORT_LOCK_WARN/
  },
  {
    name: '导出完成提示补回数量（拼上 entries 条）',
    file: 'export',
    before: '        {{ result.message }}\n',
    after: '        {{ result.message }}（{{ result.entries }} 条已写入）\n',
    expect: /AssertionError \[ERR_ASSERTION\]: export message/
  },
  {
    name: '导出结果不说明「这份导出不完整」（v-if="!result.complete" → result.complete）',
    file: 'export',
    before: '<p v-if="!result.complete" class="error">',
    after: '<p v-if="result.complete" class="error">',
    expect: /AssertionError \[ERR_ASSERTION\]: EXPORT_REASON_VISIBLE/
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
    writeFileSync(join(root, files[mutation.file]), mutated, 'utf8')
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
  assert.match(greenOutput, /PASS s23b search\/export locked UI/, `restored UI verification did not print PASS:\n${tail(greenOutput, 3000)}`)
  assertRestored()
  console.log(`PASS restored code: S23B search/export locked UI verification green (${caught}/${mutations.length} mutations caught)`)
} finally {
  restoreSources()
  restoreAssets()
}
assertRestored()
