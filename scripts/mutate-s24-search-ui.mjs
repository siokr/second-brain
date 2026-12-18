import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S24C 搜索入口界面断言的变异证明（真实 Electron 界面验收脚本必须变红）。
 * 每条变异：临时把旧行为放回 SearchPanel.vue → `tsc -p tsconfig.verify.json` + `npm run build`
 * （必须成功，否则是构建问题不是界面断言）→ 跑 scripts/verify-s24-search-ui.mjs，
 * 必须非 0 且失败在预期的 AssertionError 名称上。
 * 每轮结束立刻按原始字节写回源码与五张证据图；最外层 finally 兜底，任何异常都不会留下被改文件。
 * 全程只走 verify 脚本自带的隔离 tmp 库/userData，不接触真实记忆库、附件或密钥。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const files = { panel: 'renderer/src/components/SearchPanel.vue' }
const originals = Object.fromEntries(Object.entries(files).map(([key, relative]) => [key, readFileSync(join(root, relative))]))
const assetNames = ['s24-search-semantic.jpg', 's24-search-keyword.jpg', 's24-search-semantic-dark.jpg', 's24-search-not-ready.jpg', 's24-search-narrow.jpg']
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
  const build = completed(run(comspec, ['/d', '/s', '/c', 'npm run build'], 300000), `${label}: npm run build`)
  if (build.status !== 0) throw new Error(`${label}: npm run build failed (build error, not a UI assertion):\n${tail(`${build.stdout ?? ''}\n${build.stderr ?? ''}`)}`)
}

function verifyUi(label) {
  return completed(run(process.execPath, ['scripts/verify-s24-search-ui.mjs'], 300000), `${label}: verify UI`)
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
    name: '模型说明恢复重边框',
    before: "class=\"hint\" data-test=\"search-model-note\"",
    after: "class=\"hint\" style=\"border: 1px solid\" data-test=\"search-model-note\"",
    expect: /AssertionError \[ERR_ASSERTION\]: MODEL_NOTE_NO_FRAME/
  },
  {
    name: '模型说明遗漏下载体积',
    before: "首次联网下载约 23 MB",
    after: "首次联网下载",
    expect: /AssertionError \[ERR_ASSERTION\]: SEMANTIC_MODEL_NOTE/
  },
  {
    name: '无筛选时仍显示筛选说明',
    before: "v-else-if=\"filters.length\" class=\"hint\"",
    after: "v-else class=\"hint\"",
    expect: /AssertionError \[ERR_ASSERTION\]: NO_FILTER_NOTE_WITHOUT_FILTERS/
  },
  {
    name: '遗漏已保留筛选提示',
    before: "已保留的字段筛选仅用于关键词搜索。",
    after: "字段筛选。",
    expect: /AssertionError \[ERR_ASSERTION\]: SEMANTIC_FILTER_NOTE/
  },
  {
    name: '重复显示语义来源',
    before: "相似度 {{ scorePercent",
    after: "语义命中 · 相似度 {{ scorePercent",
    expect: /AssertionError \[ERR_ASSERTION\]: SEMANTIC_A_UI_HIT_0_SIMILARITY/
  },
  {
    name: '报错辅助文字对比度过低',
    before: "color: var(--text);\n}\n</style>",
    after: "color: var(--muted);\n}\n</style>",
    expect: /AssertionError \[ERR_ASSERTION\]: NOT_READY_HINT_CONTRAST/
  },
  {
    name: '解锁后仍隐藏敏感命中标题',
    before: "{{ hit.title || '（无标题）' }}",
    after: "{{ hit.security === 'encrypted' ? '' : hit.title || '（无标题）' }}",
    expect: /AssertionError \[ERR_ASSERTION\]: UNLOCKED_SECRET_HIT/
  },
  {
    name: '默认模式从 keyword 改成 semantic（旧行为不再默认）',
    before: "const mode = ref<SearchMode>('keyword')",
    after: "const mode = ref<SearchMode>('semantic')",
    expect: /AssertionError \[ERR_ASSERTION\]: MODE_DEFAULT_KEYWORD/
  },
  {
    name: '语义命中的 meta 被改成关键词的「命中：…」（不再显示相似度）',
    before: `<div v-if="hit.match === 'semantic'" class="hit-meta" data-test="search-hit-meta" data-match="semantic">`,
    after: `<div v-if="false" class="hit-meta" data-test="search-hit-meta" data-match="semantic">`,
    expect: /AssertionError \[ERR_ASSERTION\]: SEMANTIC_A_UI_HIT_0_META_MATCH/
  },
  {
    name: '相似度百分比算错（score*100 变成 score*10）',
    before: '`${Math.round(score * 100)}%`',
    after: '`${Math.round(score * 10)}%`',
    expect: /AssertionError \[ERR_ASSERTION\]: SEMANTIC_A_UI_HIT_0_SIMILARITY/
  },
  {
    name: '切模式时不清旧结果（上一模式的命中会残留到新模式）',
    before: "  mode.value = next\n  /* 旧模式的报错/结果不能留到新模式里；filters 状态刻意保留 */\n  error.value = null\n  errorHint.value = null\n  result.value = null\n}",
    after: "  mode.value = next\n  /* 旧模式的报错/结果不能留到新模式里；filters 状态刻意保留 */\n  error.value = null\n  errorHint.value = null\n}",
    expect: /AssertionError \[ERR_ASSERTION\]: MODE_SWITCH_CLEARS_KEYWORD_RESULT/
  },
  {
    name: '语义模式下字段筛选块不再隐藏（只适用于关键词的筛选漏进语义模式）',
    before: `<div v-if="mode === 'keyword'" class="filter-block" data-test="search-filter-block">`,
    after: `<div v-if="true" class="filter-block" data-test="search-filter-block">`,
    expect: /AssertionError \[ERR_ASSERTION\]: SEMANTIC_HIDES_FILTER_BLOCK/
  },
  {
    name: '模型未就绪时不再显示 hint（只报一句 message）',
    before: `<p v-if="errorHint" class="error-hint" data-test="search-error-hint">{{ errorHint }}</p>`,
    after: `<p v-if="false" class="error-hint" data-test="search-error-hint">{{ errorHint }}</p>`,
    expect: /AssertionError \[ERR_ASSERTION\]: NOT_READY_HINT_DOWNLOAD/
  }
]

let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const source = originals.panel.toString('utf8')
    const occurrences = source.split(mutation.before).length - 1
    assert.equal(occurrences, 1, `${mutation.name}: target must occur exactly once, found ${occurrences}`)
    const mutated = source.replace(mutation.before, mutation.after)
    assert.notEqual(mutated, source, `${mutation.name}: mutation must change the source`)
    const path = join(root, files.panel)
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
  assert.match(greenOutput, /PASS s24c search UI/, `restored UI verification did not print PASS:\n${tail(greenOutput, 3000)}`)
  assertRestored()
  console.log((green.stdout ?? '').trim())
  console.log(`PASS restored code: S24C search UI verification green (${caught}/${mutations.length} mutations caught)`)
} finally {
  restoreSources()
  restoreAssets()
}
assertRestored()
