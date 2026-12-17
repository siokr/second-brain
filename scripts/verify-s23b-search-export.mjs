import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's23b-search-export-'))
const resultFile = join(temporary, 'result.json')
const env = { ...process.env, ELECTRON_USER_DATA: temporary }
delete env.ELECTRON_RUN_AS_NODE

/** 只保留比较用的部分：路径与时间戳天然不同，不能算差异 */
const stable = (state) => ({
  search: {
    ok: state.search.ok,
    scanned: state.search.scanned,
    complete: state.search.complete,
    message: state.search.message,
    hits: state.search.hits.map((hit) => ({
      title: hit.title,
      branchPath: hit.branchPath,
      roleName: hit.roleName,
      snippet: hit.snippet,
      matchedIn: hit.matchedIn,
      security: hit.security
    }))
  },
  exports: Object.fromEntries(
    Object.entries(state.exports).map(([format, { result, content }]) => [
      format,
      {
        result: {
          ok: result.ok,
          fileName: result.fileName,
          complete: result.complete,
          entries: result.entries,
          message: result.message,
          incompleteReason: result.incompleteReason
        },
        content:
          format === 'json'
            ? stripVolatile(JSON.parse(content))
            : /* 导出时间精确到分钟：两次跑跨越整分钟时它会变，属正常抖动 */
              content.replace(/^- 导出时间：.*$/m, '- 导出时间：<ts>')
      }
    ])
  )
})

const stripVolatile = (value) => {
  if (Array.isArray(value)) return value.map(stripVolatile)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'exportedAt' && key !== 'id' && key !== 'branchId')
      .map(([key, item]) => [key, stripVolatile(item)])
  )
}

try {
  const run = spawnSync(
    electron,
    [
      'scripts/fixtures/s23b-search-export-ipc.cjs',
      '--no-sandbox',
      `--user-data-dir=${temporary}`,
      `--result=${resultFile}`
    ],
    { cwd: root, env, encoding: 'utf8', timeout: 120000 }
  )
  if (run.status !== 0) throw new Error(`Electron fixture failed: ${run.stderr || run.stdout}`)
  const r = JSON.parse(readFileSync(resultFile, 'utf8'))

  const expectNoCount = (text, label) => {
    assert.ok(text, `${label}: empty`)
    /* 提示里除了「命中 N 条」「导出 N 条」这两个真能看的数，不许再出现别的数字。
     * 先把允许的两个数摘掉，剩下的任何数字都算泄漏。 */
    const stripped = text.replace(/找到 \d+ 条/g, '找到 N 条').replace(/已导出 \d+ 条/g, '已导出 N 条')
    assert.ok(!/\d/.test(stripped), `${label}: must not contain extra numbers, got ${text}`)
  }

  /* ① 锁定态：1 条与 2 条敏感内容，对外必须逐字段完全一致 */
  assert.deepEqual(stable(r.two), stable(r.one), 'locked one/two sensitive entries must be indistinguishable')
  for (const state of [r.one, r.two]) {
    expectNoCount(state.search.message, 'search message')
    expectNoCount(state.exports.markdown.result.message, 'markdown message')
    expectNoCount(state.exports.markdown.result.incompleteReason, 'markdown incompleteReason')
    expectNoCount(state.exports.json.result.message, 'json message')
    expectNoCount(state.exports.json.result.incompleteReason, 'json incompleteReason')
    assert.equal(state.search.complete, false, 'locked search must report incomplete')
    assert.equal(state.search.hits.length, 2, 'locked search only sees public entries')
    assert.equal(state.search.scanned, 2, 'locked search scanned count only covers public entries')
    assert.equal(state.exports.markdown.result.complete, false, 'locked markdown must be incomplete')
    assert.equal(state.exports.json.result.complete, false, 'locked json must be incomplete')
    for (const format of ['markdown', 'json']) {
      const { content, result } = state.exports[format]
      const text = typeof content === 'string' ? content : JSON.stringify(content)
      assert.ok(!/敏感标题|敏感正文|敏感字段/.test(text), `${format}: sensitive content must not be exported`)
      assert.equal(result.entries, 2, `${format}: only public entries exported`)
    }
    /* 明文文件里也不许出现「缺了几条」：只允许布尔式说法 */
    const markdown = state.exports.markdown.content
    assert.ok(/不完整/.test(markdown), 'markdown must state incompleteness')
    assert.ok(!/\d+\s*条内容未导出/.test(markdown), 'markdown must not report the skipped count')
    const json = JSON.parse(state.exports.json.content)
    assert.equal(json.counts.hasSkipped, true, 'json counts.hasSkipped must be true when locked')
    assert.ok(!('skipped' in json), 'json must not carry per-entry skipped records')
    assert.ok(!('skippedLocked' in json.counts), 'json must not count skippedLocked')
    assert.ok(!('skippedUnreadable' in json.counts), 'json must not count skippedUnreadable')
    /* 锁定分支的 entryCount 必须是 0：这个字段本身就是「加密分支有几条」的答案 */
    const secret = json.branches.find((b) => b.security === 'encrypted')
    assert.ok(secret, 'json must still list the encrypted branch as a placeholder')
    assert.equal(secret.entryCount, 0, 'locked branch entryCount must not carry the real count')
    assert.equal(secret.hasSkipped, true, 'locked branch must be marked hasSkipped')
  }

  /* ② 解锁后必须恢复精确行为：两条敏感内容都要出现、都要能搜到 */
  assert.equal(r.unlocked.search.complete, true, 'unlocked search must be complete')
  assert.equal(r.unlocked.search.hits.length, 4, 'unlocked search sees all four entries')
  assert.equal(r.unlocked.search.scanned, 4, 'unlocked search scans all four entries')
  assert.equal(r.unlocked.exports.markdown.result.entries, 4, 'unlocked markdown exports all four')
  assert.equal(r.unlocked.exports.json.result.entries, 4, 'unlocked json exports all four')
  assert.equal(r.unlocked.exports.markdown.result.complete, true, 'unlocked markdown complete')
  assert.equal(JSON.parse(r.unlocked.exports.json.content).counts.hasSkipped, false, 'unlocked json has no gap')
  assert.ok(/敏感标题乙/.test(r.unlocked.exports.markdown.content), 'unlocked markdown contains the second sensitive entry')

  console.log(
    'PASS S23B search/export lock projection: locked one-vs-two sensitive entries identical; ' +
      'no counts or ids; unlocked restores exact 4 entries'
  )
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
