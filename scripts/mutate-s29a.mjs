/** 只改验收构建副本和虚构清单。必须由预期断言拦截，最后完整复跑。 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const script = 'scripts/verify-s29a.mjs'
execFileSync(process.execPath,[script],{stdio:'inherit'})
mkdirSync('tmp',{recursive:true})
const dir = mkdtempSync(resolve('tmp','s29a-red-'))
const qa = 'out/verify/main/search/qa.js'
const send = 'out/verify/main/search/qa-send.js'
const transport = 'out/verify/main/ai/qa-transport.js'
const edits = [
  ['PLAN','scripts/fixtures/s29-cases.mjs',"['A1',","['A2',"],
  ['MANIFEST','scripts/fixtures/s29-cases.mjs','9999','9988'],
  ['PROMPT',transport,'content: INSTRUCTIONS',"content: INSTRUCTIONS + input.question"],
  ['SEARCH',qa,'text: source.text, truncated:',"text: 'wrong', truncated:"],
  ['PREVIEW',send,'...structuredClone(body) }',"...structuredClone(body), question:'wrong' }"],
  ['ONCE',send,'pending = null;\n        const epoch = generation;', 'const epoch = generation;'],
  ['PAYLOAD',transport,'question: input.question, sources',"question: input.question, sources, title:'local'"],
  ['RESPONSE',send,'simulated: false, answer','simulated: true, answer'],
  ['LOCATE',qa,'return { setRole, clear, search, locate, branches, ...send }','return { setRole, clear, search, locate: () => ({ok:false}), branches, ...send }'],
  ['OFFLINE',transport,'const response = await fetchImpl(', 'await fetch().catch(()=>{}); const response = await fetchImpl(']
]
try {
  for (const path of ['out/verify',script,'scripts/fixtures/s28-cases.mjs','scripts/fixtures/s29-cases.mjs']) {
    cpSync(path,join(dir,path),{recursive:true})
  }
  for (const [label,path,from,to] of edits) {
    const file = join(dir,path)
    const src = readFileSync(file,'utf8').replaceAll('\r\n','\n')
    assert.equal(src.split(from).length,2,label)
    writeFileSync(file,src.replace(from,to))
    try {
      const child = spawnSync(process.execPath,[join(dir,script),'--compiled'],{encoding:'utf8',timeout:15000,windowsHide:true})
      if (child.error) throw child.error
      assert.equal(child.status,1,label)
      assert.equal(child.stderr.match(/AssertionError \[ERR_ASSERTION\]: CHECK_S29A_(\w+)/)?.[1],label,child.stderr.slice(0,500))
      console.log('RED',label)
    } finally {
      writeFileSync(file,src)
    }
  }
  execFileSync(process.execPath,[join(dir,script),'--compiled'],{stdio:'inherit'})
  console.log('PASS S29A mutations ' + edits.length + '/' + edits.length)
} finally {
  rmSync(dir,{recursive:true,force:true})
}
