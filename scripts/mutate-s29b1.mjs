import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, cpSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { mutateQaUi } from './lib/mutate-qa-ui.mjs'

const require = createRequire(import.meta.url)
const dir = mkdtempSync(resolve('tmp', 's29b1-'))
const valid = { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15,
  prompt_cache_hit_tokens: 2, prompt_cache_miss_tokens: 10, extra: 'ignored' }
const basic = { input: 12, output: 3, total: 15 }
const answer = { status: 'insufficient', claims: [] }
const cases = [
  ['FIELDS', valid, { ...basic, cache: { hit: 2, miss: 10 } }, '{ input, output, total }', '{ ...raw, input, output, total }'],
  ['TOTAL', { ...valid, total_tokens: 16 }, undefined, ' || input + output !== total', ''],
  ['NEGATIVE', { ...valid, prompt_tokens: -1, total_tokens: 2 }, undefined, ' && value >= 0', ''],
  ['FRACTION', { ...valid, completion_tokens: 0.5, total_tokens: 12.5 }, undefined, 'Number.isSafeInteger', 'Number.isFinite'],
  ['UNSAFE', { ...valid, prompt_tokens: 2 ** 54, completion_tokens: 0, total_tokens: 2 ** 54 }, undefined, 'Number.isSafeInteger', 'Number.isInteger'],
  ['CACHE_SUM', { ...valid, prompt_cache_hit_tokens: 1 }, basic, ' && hit + miss === input', ''],
  ['STRING', { ...valid, prompt_tokens: '12' }, undefined, 'parseUsage(usage)', 'parseUsage({...usage,prompt_tokens:Number(usage.prompt_tokens)})'],
  ['MISSING', undefined, undefined, 'usage: parseUsage(usage)', 'usage: parseUsage(usage) ?? {input:0,output:0,total:0}']
]
try {
  const source = resolve('out/verify')
  for (const f of ['main/ai/endpoint.js','main/ai/qa-answer.js','shared/ai.js'])
    cpSync(join(source,f),join(dir,f))
  const src = readFileSync(join(source,'main/ai/qa-transport.js'),'utf8')
  async function run(code, [name, usage, expected]) {
    const path = join(dir,'main/ai',name + '.cjs')
    writeFileSync(path,code)
    delete require.cache[path]
    const { requestQa } = require(path)
    const result = await requestQa({ endpoint:'https://demo.invalid/v1/chat/completions', model:'demo',
      question:'演示',sources:[{ref:'S1',text:'演示'}] },'demo',new AbortController().signal,
      async () => Response.json({usage,choices:[{message:{content:JSON.stringify(answer)}}]}))
    assert.deepEqual(result,expected ? {...answer,usage:expected} : answer,name)
  }
  for (const item of cases) {
    const [name,,,from,to] = item
    await run(src,item)
    assert.equal(src.split(from).length,2,name)
    await assert.rejects(run(src.replace(from,to),item), e=>e.code==='ERR_ASSERTION' && e.message.startsWith(name))
    await run(src,item)
    console.log('RED/GREEN',name)
  }
} finally {
  rmSync(dir,{recursive:true,force:true})
}
mutateQaUi('s29b1',['COUNTS','CACHE','TIME','UNKNOWN'])
