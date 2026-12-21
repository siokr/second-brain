/** 仅扰动临时评估副本。每次必须由目标断言拦下，最后重跑未修改的正式脚本。 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const main = new URL('../verify-s31a.mjs',import.meta.url)
const source = readFileSync(main,'utf8').replace("'./fixtures/s28-cases.mjs'",
  JSON.stringify(new URL('./fixtures/s28-cases.mjs',main).href))
const edits = [
  ['GRADE','gold.every(k => ranks.some','gold.some(k => ranks.some'],
  ['GRADE','gold.includes(r.key) && r.support','gold.includes(r.key)'],
  ['GRADE','first: supports[0]','first: supports.some(Boolean)'],
  ['NEGATIVE',"r.kind === '无答案' && x.ranks.length","r.kind === '权限' && x.ranks.length"],
  ['OFFLINE','const start = performance.now()', 'await fetch().catch(()=>{}); const start = performance.now()'],
  ['BOUNDARY',"boundary = !locked", "if (type === 'document') texts.push('范围外取货标识和后端端口。'); boundary = !locked"],
  ['STATE','qa.setRole(role)',"qa.setRole('')"],
  ['STATE','isVaultLocked: () => locked','isVaultLocked: () => false'],
  ['ACCESS','branchIds: [branch]','branchIds: [branch,outside]'],
  ['LIMIT','check(candidates.length <= 3','if(candidates.length) candidates.push(candidates[0]); check(candidates.length <= 3'],
  ['LOCATE','ref })','ref: "S99" })'],
  ['ORDER',"match === 'keyword'","match === 'semantic'"],
  ['PREFIX','const ranks = candidates.map',"if(method==='hybrid') candidates.length=0; const ranks = candidates.map"],
  ['READONLY','check(writes() === before', "db.db.exec('UPDATE entry SET created_at=1'); check(writes() === before"],
  ['MODEL','embedded = true','embedded = false'],
  ['DEGRADED','return model.embed(texts,type,guard)',"throw Error('模拟模型不可用')"],
  ['DATA','notes,notes,cases)','notes,notes,cases.slice(1))'],
  ['HIT','const grade = score(gold,ranks)',"if(method==='hybrid' && name==='B' && index<3) ranks.length=0; const grade = score(gold,ranks)"],
  ['DENIED',"query: keyword ?? question","query: event==='revoke' ? '薄荷' : keyword ?? question"],
  ['EXTENDED',"truncated, support:", "truncated: false, support:"]
]
const dir = mkdtempSync(resolve('tmp','s31a-red-'))
try {
  const file = join(dir,'probe.mjs')
  for (const [label,from,to] of edits) {
    assert.equal(source.split(from).length,2,from)
    writeFileSync(file,source.replace(from,to))
    const child = spawnSync(process.execPath,[file,'--child'],{ encoding:'utf8',timeout:90000,windowsHide:true })
    if (child.error) throw child.error
    assert.equal(child.status,1,label)
    assert.equal(child.stderr.match(/AssertionError \[ERR_ASSERTION\]: CHECK_S31A_(\w+)/)?.[1],
      label,child.stderr.slice(-900))
    console.log('RED',label)
  }
  execFileSync(process.execPath,[fileURLToPath(main),'--child'],{stdio:'inherit'})
  console.log('PASS S31A mutations',edits.length + '/' + edits.length)
} finally {
  rmSync(dir,{recursive:true,force:true})
}
