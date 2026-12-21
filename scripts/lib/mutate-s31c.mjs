/** 每项只改动临时副本，用最小档真实模型复验，不用时延阈值判断正确性。 */
import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const main = fileURLToPath(new URL('../verify-s31c.mjs',import.meta.url))
const source = readFileSync(main,'utf8')
const edits = [
  ['KEYWORD','qa.search(input)',"qa.search({...input,query:fact})"],
  ['OFFLINE','const lexical =','await fetch().catch(()=>{}); const lexical ='],
  ['MODEL','const model = createOfflineEmbedder','const model = {offline:true,embed:async()=>{throw Error()}}; void createOfflineEmbedder'],
  ['COVERAGE','i < size','i < size-1'],
  ['HIT','const result = await qa.searchHybrid(input,question,observed)',
    'const result = await qa.searchHybrid(input,question,observed); result.candidates = []',1],
  ['LOCATE','const loc = qa.locate(ref)','const loc = qa.locate({...ref,ref:"S99"})'],
  ['READONLY','const cold = await measure()', "db.exec('UPDATE entry SET created_at=0'); const cold = await measure()"],
  ['CANCEL',"interrupt('cancel',() => qa.clear())","interrupt('cancel',() => {})"],
  ['BATCH',"interrupt('batch',() => qa.clear())","interrupt('batch',() => {})"],
  ['LOCK','locked = true; epoch++','locked = false'],
  ['ROLE','qa.setRole(other); qa.setRole(role)','void 0'],
  ['REVOKE', "UPDATE entry SET security='strict' WHERE id=?", "UPDATE entry SET security='strict' WHERE 0 AND id=?"],
  ['STOP','const end = now()', "await observed.embed([question],'query',()=>{}); const end = now()"],
  ['STALE','!qa.locate(previous).ok','!cached.ok'],
  ['REVOKED',"SET security='strict'", "SET security='public'"]
]
const dir = mkdtempSync(resolve('tmp','s31c-red-'))
const args = ['--child','100']
try {
  const file = join(dir,'case.mjs')
  for (const [name,from,to,extra=0] of edits) {
    assert.equal(source.split(from).length,2+extra,name)
    let changed = source.replace(from,to)
    if (name === 'STALE') changed = changed.replace('const stops = {}','const cached = qa.locate(previous); const stops = {}')
    writeFileSync(file,changed)
    const child = spawnSync(process.execPath,[file,...args],{encoding:'utf8',windowsHide:true,timeout:60000})
    if (child.error) throw child.error
    assert.equal(child.status,1,name)
    assert.equal(child.stderr.match(/AssertionError \[ERR_ASSERTION\]: CHECK_S31C_(\w+)/)?.[1],
      name,child.stderr.slice(-800))
    console.log('RED',name)
  }
  execFileSync(process.execPath,[main,...args],{stdio:'inherit'})
  console.log('PASS S31C mutations',edits.length + '/' + edits.length)
} finally {
  rmSync(dir,{recursive:true,force:true})
}
