/** S30B.2 独立离线专项。加 --mutate 在编译副本中验证断言；--model 使用已缓存的 BGE。 */
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mutateQaSend } from './lib/mutate-qa-send.mjs'

const require = createRequire(import.meta.url)
const run = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' })
run(require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.verify.json')
const name = 'verify-s30b2'
const moduleName = 'qa-semantic'
const local = 'local-embedder'
if (process.argv.includes('--model')) process.env.S30B2_REAL = '1'
if (!process.argv.includes('--mutate')) {
  run('--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s30b2.js')
} else {
  const edits = [
    ['EMPTY', 'let batch = [];', 'await embed([query], "query"); let batch = [];'],
    ['INPUT', 'embed([query],', 'embed(["wrong"],'],
    ['BATCH', 'batch.length < semantic_1.SEMANTIC_BATCH_SIZE', 'batch.length < 32'],
    ['RANK', 'b.score - a.score', 'a.score - b.score'],
    ['RANK', 'score < semantic_1.SEMANTIC_MIN_SCORE', 'score < 0.6'],
    ['RANK', 'previous >= 0', 'false'],
    ['TRANSIENT', 'best.push({ ...part, score })', 'best.push({ ...part, score, vector:vectors[i] })'],
    ['LIMIT', 'best.length > qa_evidence_1.MAX_SOURCES', 'best.length > 4'],
    ['POLICY', 'model.offline !== true', 'false'],
    ['FINITE', '!vector.every(Number.isFinite)', 'false'],
    ['SHAPE', '(0, semantic_1.checkVectors)(vectors, texts.length, model.dim);', ''],
    ['CANCEL', 'if (ticket !== generation)', 'if (false)', 'qa'],
    ['LOCK', 'deps.isVaultLocked() ||', 'false ||', 'qa'],
    ['ROLE', 'function setRole(id) {\n        clear();', 'function setRole(id) {', 'qa'],
    ['WRITE', 'checkWrites();', '', 'qa'],
    ['FRESH', 'return best;', 'return best.length ? (model.cached ??= best) : best;'],
    ['OFFLINE', 'makeEmbedder(cacheDir, true)', 'makeEmbedder(cacheDir, false)', local]
  ]
  if (process.env.S30B2_REAL === '1') edits.push(
    ['BGE', 'vectors.push(vector);', 'vectors.push(vector.fill(0));', local],
    ['LOAD_GUARD', 'check?.();', '', local]
  )
  mutateQaSend(name, 'S30B2', edits.map(([label, from, to, file]) => [label, from, to, file ?? moduleName]))
}
