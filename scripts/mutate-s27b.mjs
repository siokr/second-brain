/** 每次仅破坏隔离副本一处，必须触发对应断言。编译、超时和进程错误不计作红灯。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const answer = [
  ['MULTI', 'return { status, claims: checked };', 'return { status, claims: checked.slice(0, 1) };'],
  ['NONE', "return { status, claims: [] };", "return { status: 'answered', claims: [] };"],
  ['UNICODE', 'Array.from(value).length', 'value.length'],
  ['WRAPPED', 'JSON.parse(content)', 'JSON.parse(content.slice(content.indexOf("{")))'],
  ['TRAILING', 'JSON.parse(content)', 'JSON.parse(content.slice(0, content.lastIndexOf("}") + 1))'],
  ['DUP_KEYS', 'requireValid(fields === 2 + 2 * claims.length);', ''],
  ['STATUS', "status === 'answered' && ", ''],
  ['NONE_CLAIM', 'requireValid(claims.length === 0);', ''],
  ['NO_CLAIM', ' && claims.length > 0', ''],
  ['MAX_CLAIMS', 'exports.MAX_CLAIMS = 12;', 'exports.MAX_CLAIMS = 13;'],
  ['BYTES', "Buffer.byteLength(content, 'utf8')", 'content.length'],
  ['LATER', 'sent.has(ref)', 'true'],
  ['BLANK', '!value.trim() || ', ''],
  ['LENGTH', 'exports.MAX_CLAIM_CHARS = 400;', 'exports.MAX_CLAIM_CHARS = 401;'],
  ['CONTROL', String.raw`\p{Cc}`, ''],
  ['HTML', '<[^>]*>|', ''],
  ['MARKDOWN', String.raw`\*\*.+\*\*|`, ''],
  ['URL', String.raw`if (/[/\\]{2}|`, String.raw`if (false && /[/\\]{2}|`],
  ['DOMAIN', String.raw`if (/(?:www\.`, String.raw`if (false && /(?:www\.`],
  ['INLINE', String.raw`|\[\s*S?\d+\s*\]`, ''],
  ['EMPTY', 'citations.length > 0 && ', ''],
  ['DUPLICATE', 'requireValid(new Set(citations).size === citations.length);', ''],
  ['UNKNOWN', 'citations.every(', 'citations.some(']
]
const wire = [
  ['ENDPOINT', 'fetchImpl(input.endpoint,', 'fetchImpl("https://other.invalid",'],
  ['REDIRECT', "redirect: 'error'", "redirect: 'follow'"],
  ['CREDENTIALS', "credentials: 'omit'", "credentials: 'include'"],
  ['POST', "method: 'POST'", "method: 'PUT'"],
  ['AUTH', 'Bearer ', 'Basic '],
  ['CONTENT_TYPE', "'application/json'", "'text/plain'"],
  ['PROTOCOL', 'stream: false', 'stream: true'],
  ['ROLES', "role: 'user'", "role: 'system'"],
  ['PROMPT', 'content: INSTRUCTIONS', 'content: input.sources[0].text'],
  ['DATA', 'input.sources.map(({ ref, text }) => ({ ref, text }))', 'input.sources'],
  ['NO_METADATA', 'model: input.model,', 'model: input.model, key: apiKey,'],
  ['SERVICE', '!response.ok || ', ''],
  ['ONCE_SERVICE', "failure = 'SERVICE';", "failure = 'SERVICE'; await fetchImpl(input.endpoint, {});"],
  ['FOLLOWED', 'response.redirected || ', ''],
  ['NETWORK', 'catch {\n        throw new Error(controller.signal.aborted', 'catch (err) { if (!controller.signal.aborted && failure === "NETWORK") throw err; throw new Error(controller.signal.aborted'],
  ['MANY', 'choices.length !== 1', 'false'],
  ['PARTIAL', "choice.finish_reason !== 'stop'", 'false'],
  ['REF_BOUNDARY', 'sources.map(source => source.ref)', '["S1", "S2", "S3"]'],
  ['WIRE_LIMIT', 'if (bytes > MAX_RESPONSE_BYTES)', 'if (false)'],
  ['DECLARED', "Number(response.headers.get('content-length'))", '0'],
  ['STREAM_LIMIT', 'bytes += chunk.value.byteLength;', 'bytes = chunk.value.byteLength;'],
  ['ABORT_BODY', 'cancel();\n        throw error;', 'throw error;'],
  ['MALFORMED', 'fatal: true', 'fatal: false'],
  ['BEFORE', 'if (signal.aborted)', 'if (false)'],
  ['CANCEL', "controller.abort('CANCELLED')", 'undefined'],
  ['TIMEOUT', "controller.abort('TIMEOUT')", "controller.abort('NETWORK')"],
  ['ABORT_FETCH', 'signal: controller.signal,', 'signal: signal,']
]

const tmp = resolve('tmp')
mkdirSync(tmp, { recursive: true })
const copy = mkdtempSync(join(tmp, 's27b-mutations-'))
const exe = 'scripts/verify-s27b.js'
function run(expected) {
  const result = spawnSync(process.execPath, [join(copy, exe)], { encoding: 'utf8', timeout: 10000, windowsHide: true })
  if (result.error) throw result.error
  if (!expected) {
    assert.equal(result.status, 0, result.stderr.slice(0,500))
    assert.match(result.stdout, /PASS S27B:/)
    console.log(result.stdout.trim())
    return
  }
  const label = /AssertionError \[ERR_ASSERTION\]: CHECK_S27B_(\w+)/.exec(result.stderr)?.[1]
  assert.equal(result.status, 1, expected)
  assert.equal(label, expected, expected + ' 失败位置不符')
  console.log('RED', label)
}

try {
  for (const dir of ['main/ai', 'scripts', 'shared']) mkdirSync(join(copy, dir), { recursive: true })
  const modules = [['main/ai/qa-answer.js', answer], ['main/ai/qa-transport.js', wire]]
  for (const path of [exe, 'main/ai/endpoint.js', 'shared/ai.js', ...modules.map(([file]) => file)]) {
    writeFileSync(join(copy, path), readFileSync(join('out/verify', path), 'utf8').replaceAll('\r\n', '\n'))
  }
  run()
  for (const [path, edits] of modules) {
    const file = join(copy, path)
    const original = readFileSync(file, 'utf8')
    for (const [label, before, after] of edits) {
      assert.equal(original.split(before).length, 2, label + ' 变异点不唯一')
      writeFileSync(file, original.replace(before, after))
      try { run(label) } finally { writeFileSync(file, original) }
    }
  }
  run()
  console.log('PASS S27B mutations ' + (answer.length + wire.length) + '/' + (answer.length + wire.length))
} finally {
  rmSync(copy, { recursive: true, force: true })
}
