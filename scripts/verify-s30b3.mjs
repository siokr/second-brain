import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mutateQaSend } from './lib/mutate-qa-send.mjs'

const require = createRequire(import.meta.url)
const run = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit' })
run(require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.verify.json')
const name = 'verify-s30b3'
if (process.argv.includes('--model')) process.env.S30B3_REAL = '1'
if (!process.argv.includes('--mutate')) {
  run('--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s30b3.js')
} else {
  const edits = [
    ['ORDER', 'hits.push(', 'hits.unshift('],
    ['ORDER', 'if (hits.some(hit => hit.entryId === part.entryId))', 'if (false)'],
    ['QUESTION', 'question.trim() || keyword', 'keyword'],
    ['LABELS', 'index < keywordCount', 'index <= keywordCount'],
    ['LABELS', 'return { ...item, match:', 'return { ...item, id: source.entryId, match:'],
    ['OFFSET', 'sources.set(ref, source);', 'sources.set(ref, {...source,start:0});'],
    ['OUTSIDE', 'found.bodyMd.slice(found.start, found.end).includes(text)', 'found.bodyMd.includes(text)', 'qa-send'],
    ['PREVIEW', 'const body = { endpoint, model, question, sources };', '$& await deps.simulate(body, new AbortController().signal);', 'qa-send'],
    ['PAYLOAD', 'const body = { endpoint, model, question, sources };', '$& body.sources[0].match="semantic";', 'qa-send'],
    ['KEYWORD', 'question.trim() || keyword', 'question.trim()'],
    ['LIMIT', 'if (hits.length === qa_evidence_1.MAX_SOURCES)', 'if (false)'],
    ['FALLBACK', 'semanticUnavailable: true', 'semanticUnavailable: false'],
    ['RACE', 'corpus.check();\n                return { ...publish', 'return { ...publish'],
    ['LOCK', 'deps.isVaultLocked() ||', 'false ||'],
    ['LENGTH', 'Array.from(question.trim()).length > qa_passage_1.QA_MAX_CHARS', 'false'],
    ['DELETED', 'request.check();\n            const repos', 'try { request.check() } catch { return {ok:true, bodyMd:source.text} }\n            const repos'],
    ['FULL', 'if (count === qa_evidence_1.MAX_SOURCES)', 'if (false)']
  ]
  if (process.env.S30B3_REAL === '1') edits.push(['BGE','vectors.push(vector);','vectors.push(vector.fill(0));','local-embedder'])
  mutateQaSend(name, 'S30B3', edits.map(([label, from, to, file]) => [label, from, to, file ?? 'qa']))
}
