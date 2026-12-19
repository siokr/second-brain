/** 在隔离目录中只改编译副本。每次必须由目标断言失败，不能把运行时异常当作证明。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const tmp = join(root, 'tmp')
const edits = [
  ['PREVIEW_PRIVATE', 'previewId: id,', "previewId: id, title: 'C_TITLE',"],
  ['PREVIEW_MATCH', 'previewId: id,', 'previewId: id, id,'],
  ['ONCE', 'pending = null;\n        const epoch', 'const epoch'],
  ['TRANSPORT_PRIVATE', 'structuredClone(body), controller.signal', "{ ...body, path: 'D_PATH' }, controller.signal"],
  ['TRANSPORT_MATCH', 'structuredClone(body), controller.signal', "{ ...body, question: '' }, controller.signal"],
  ['INJECT', '.includes(text)', '.includes("")'],
  ['OTHER_RANGE', '.slice(found.start, found.end)', ''],
  ['EMPTY_TEXT', '!item.text.trim()', 'false'],
  ['EXTRA_FIELD', "k !== 'ref' && k !== 'text'", 'false'],
  ['NONE', '!payload.sources.length ||', ''],
  ['DUPLICATE', 'sources.some(s => s.ref === item.ref)', 'false'],
  ['EMPTY_QUESTION', '!payload.question.trim()', 'false'],
  ['FORGED', "Object.keys(payload).some(k => !['requestId', 'question', 'sources'].includes(k))", 'false'],
  ['UNCONFIGURED', '!status?.keyConfigured', 'false'],
  ['CANCEL', 'pending = null;\n        running?.abort()', 'running?.abort()'],
  ['REPLACED', 'current.id !== previewId', 'false'],
  ['MODEL', 'config.model !== body.model', 'false'],
  ['ENDPOINT', 'config.endpoint !== body.endpoint', 'false'],
  ['PROVIDER', 'config.provider !== provider', 'false'],
  ['ADDRESS', 'url.search ||', ''],
  ['SECOND_FORGED', 'sources.every(', 'sources.some('],
  ['PAIR', 'const body = { endpoint, model, question, sources };',
    'const body = { endpoint, model, question, sources: sources.slice(0, 1) };'],
  ['PREVIEW_RACE', 'epoch !== generation || !matches(requestId, sources)', '!matches(requestId, sources)'],
  ['PREVIEW_RECHECK', 'epoch !== generation || !matches(requestId, sources)', 'epoch !== generation'],
  ['SNAPSHOT', '...structuredClone(body)', '...body'],
  ['PENDING_CANCEL', 'epoch !== generation || !config', '!config'],
  ['PENDING_EDIT', 'config.provider !== provider || !matches(requestId, body.sources)', 'config.provider !== provider'],
  ['ABORT', 'running?.abort();', ''],
  ['LATE', 'epoch !== generation || !matches(requestId, body.sources)', '!matches(requestId, body.sources)'],
  ['LATE_DELETE', 'epoch !== generation || !matches(requestId, body.sources)', 'epoch !== generation'],
  ['OFFLINE', 'async function localSimulation(_request, _signal) { }',
    "async function localSimulation(_request, _signal) { try { fetch('https://qa.invalid') } catch {} }"]
]

mkdirSync(tmp, { recursive: true })
const copy = mkdtempSync(join(tmp, 's27a-mutation-'))
function run(expected) {
  const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(copy, 'scripts/verify-s27a.js')], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15000
  })
  if (result.error) throw result.error
  if (!expected) {
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /PASS S27A:/)
    console.log(result.stdout.trim())
    return
  }
  const label = /AssertionError \[ERR_ASSERTION\]: CHECK_S27A_(\w+)/.exec(result.stderr)?.[1]
  assert.equal(result.status, 1, expected)
  assert.equal(label, expected, expected + ' 错误位置不符')
  console.log('RED', label)
}
try {
  cpSync(join(root, 'out', 'verify'), copy, { recursive: true })
  const file = join(copy, 'main/search/qa-send.js')
  const original = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  run()
  for (const [label, anchor, replacement] of edits) {
    assert.equal(original.split(anchor).length, 2, label + ' 变异点不唯一')
    writeFileSync(file, original.replace(anchor, replacement))
    try {
      run(label)
    } finally {
      writeFileSync(file, original)
    }
  }
  run()
  console.log('PASS S27A mutations ' + edits.length + '/' + edits.length)
} finally {
  rmSync(copy, { recursive: true, force: true })
}
