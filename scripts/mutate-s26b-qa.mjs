/** 只改独立目录内编译好的 JS。编译错误、运行异常和超时均不能冒充变异成功。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const tmp = join(root, 'tmp')
const session = 'qa'
const evidence = 'qa-evidence'
const passage = 'qa-passage'
const edits = [
  ['BRANCH_LOCK', session, '!roleId || !repos || !deps.getDb() || deps.isVaultLocked()', '!roleId || !repos || !deps.getDb()'],
  ['BRANCH_OPTIONS', evidence, 'rows.filter(branch => inScope(branch, branches, scope))', 'rows'],
  // 搜索范围、隐私与输出。
  ['VISIBLE_ONLY', evidence, 'entry.roleIds.every(id => roles.has(id))', 'true'],
  ['VISIBLE_ONLY', evidence, 'return selected;', 'return true;'],
  ['NO_DESCENDANTS', evidence, 'scope.includeDescendants &&', ''],
  ['DESCENDANTS', evidence, 'scope.includeDescendants &&', 'false &&'],
  ['ANCESTOR', evidence, '!ordinary(current.security)', 'false'],
  ['OVERRIDE', evidence, '!ordinary(current.securityOverride)', 'false'],
  ['ORPHAN', evidence, 'return false; // 祖先缺失或跨角色', 'return selected;'],
  ['CYCLE', evidence, 'if (seen.has(current.id) ||', 'if (seen.has(current.id)) return selected; if ('],
  ['FORGED', session, 'if (!validSearch(input))\n            return { ok: false, code: \'INVALID\' };', 'if (!validSearch(input) && !input.authorized) return { ok: false, code: "INVALID" };'],
  ['NO_METADATA', session, 'const item = { ref, title:', 'const item = { id: source.entryId, ref, title:'],
  ['NO_COUNTS', session, 'requestId, candidates };', 'requestId, candidates, hiddenCount: 1 };'],
  // 只读、锁库、跨窗口、跨请求、陈旧引用。
  ['READ_ONLY', session, 'if (entry) {', "if (entry) { repos.roles.create({ name: 'unexpected' });"],
  ['WINDOW', session, 'input.requestId !== request.id ||', ''],
  ['REQUEST', session, 'const requestId = (0, node_crypto_1.randomUUID)();',
    'const requestId = search.sessionId ??= (0, node_crypto_1.randomUUID)();'],
  ['REF', session, 'request.sources.get(input.ref)', "request.sources.get('S1')"],
  ['FORGED_LOCATE', session, "key !== 'requestId' && key !== 'ref'", 'false'],
  ['CLEAR', session, 'function clear() {', 'function clear() { return;'],
  ['EMPTY_RESULT', session, 'function search(input) {\n        clear();', 'function search(input) {'],
  ['ROLE_SWITCH', session, 'function setRole(id) {\n        clear();', 'function setRole(id) {'],
  ['LOCK', session, 'deps.isVaultLocked() ||', 'false ||'],
  ['RELOCK', session, 'deps.lockEpoch() !== epoch', 'false'],
  ['DATABASE', session, 'deps.getDb() !== db', 'false'],
  ['REVERTED', session, 'checkWrites();', ''],
  ['TEXT_CHANGED', evidence, 'entry.bodyMd.slice(source.start, source.end) !== source.text', 'false'],
  ['REVISION', evidence, 'entry.updatedAt !== source.updatedAt', 'false'],
  ['RECHECK_PERMISSION', evidence, '!entry || !accepts(entry) ||', '!entry ||'],
  // 分页、引用定位与正文边界。
  ['PAGE', evidence, 'if (page.length < PAGE_SIZE)', 'if (true)'],
  ['LIMIT', evidence, 'const MAX_SOURCES = 3;', 'const MAX_SOURCES = 4;'],
  ['ATTACHMENT', passage, '(0, markdown_images_1.splitBodyBlocks)(bodyMd)', "[{kind:'text', text:bodyMd, start:0}]"],
  ['OFFSET', passage, 'block.start + line.index', 'block.start + 0'],
  ['RAW_ATTACHMENT', passage, String.raw`/attachment:|data:image\//i.test(paragraph)`, 'false'],
  ['BUDGET', passage, 'exports.QA_MAX_CHARS = 400;', 'exports.QA_MAX_CHARS = 401;'],
  // S30B.1 在真实 SQLite 会话中逐个破坏语义正文流，不改变关键词入口。
  ['CORPUS_BODY', evidence, 'yield { ...passage, entryId:', 'yield { ...passage, text: entry.title + passage.text, entryId:'],
  ['CORPUS_BODY', evidence, 'for (const entry of permittedEntries(repos, scope)) {\n        for (const passage', 'for (const entry of repos.entries.listByBranch([...scope.roots][0])) {\n        for (const passage'],
  ['CORPUS_BODY', passage, '++count < exports.QA_MAX_CHARS', '++count <= exports.QA_MAX_CHARS'],
  ['CORPUS_POSITION', passage, 'start: offset + from', 'start: offset'],
  ['CORPUS_SCOPE', session, 'corpusPassages)(context.repos, context.scope, check)', 'corpusPassages)(context.repos, {...context.scope, roots:new Set([...context.scope.roots].slice(0,1)), includeDescendants:false}, check)'],
  ['CORPUS_PAGE', session, 'passages: (0, qa_evidence_1.corpusPassages)(context.repos, context.scope, check)', 'passages: Array.from((0, qa_evidence_1.corpusPassages)(context.repos, context.scope, check)).slice(0, 200)'],
  ['CORPUS_READ_ONLY', session, 'function openCorpus(input) {', 'function openCorpus(input) { deps.getDb().exec("UPDATE entry SET title=title");'],
  ['CORPUS_INVALID', session, 'if (!validSearch(input))\n            return null;', ''],
  ['CORPUS_LOCKED', session, 'const context = openScope(input);\n        if (!context)', 'const context = openScope(input); if (!context) return {}; if (false)'],
  ['CORPUS_START', evidence, 'function* corpusPassages(repos, scope, check) {\n    check();', 'function* corpusPassages(repos, scope, check) {'],
  ['CORPUS_CANCEL', session, 'if (ticket !== generation)', 'if (false)'],
  ['CORPUS_EPOCH', session, 'context.check();', 'if (deps.isVaultLocked()) context.check();'],
  ['CORPUS_WRITE', session, 'context.check();', 'try {context.check()} catch (e) {if (!e.message.includes("数据已变化")) throw e}'],
  ['OFFLINE', session, 'function createQaSession(deps) {', "function createQaSession(deps) { try { fetch('https://offline.invalid'); } catch {}"],
  ['MODEL', session, 'function createQaSession(deps) {', "function createQaSession(deps) { require('./local-embedder');"]
]

mkdirSync(tmp, { recursive: true })
const copy = mkdtempSync(join(tmp, 's26b-mutate-'))
const exe = join(copy, 'scripts', 'verify-s26b-qa.js')
function run(expected) {
  const child = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', exe], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 45000
  })
  if (child.error) throw child.error
  if (!expected) {
    assert.equal(child.status, 0, child.stderr)
    assert.match(child.stdout, /PASS S26B QA/)
    console.log(child.stdout.trim())
    return
  }
  const failure = /(?:AssertionError \[ERR_ASSERTION\]|Error): CHECK_QA_(\w+)/.exec(child.stderr)
  assert.equal(child.status, 1, expected + ': 应失败，实际 ' + child.status)
  assert.equal(failure?.[1], expected, expected + ': 错误位置不符\n' + child.stderr.slice(-900))
}
try {
  cpSync(join(root, 'out', 'verify'), copy, { recursive: true })
  run()
  for (const [label, module, anchor, replacement] of edits) {
    const file = join(copy, 'main', 'search', module + '.js')
    const original = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
    assert.equal(original.split(anchor).length, 2, label + ': 变异点必须唯一 ' + anchor)
    writeFileSync(file, original.replace(anchor, replacement))
    try {
      run(label)
      console.log('RED', label, module, anchor.replaceAll('\n', ' '))
    } finally {
      writeFileSync(file, original)
    }
  }
  run()
  console.log('PASS S26B QA mutations ' + edits.length + '/' + edits.length)
} finally {
  rmSync(copy, { recursive: true, force: true })
}
