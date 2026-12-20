/** 只破坏隔离编译副本。断言名、退出码与恢复后的成功均需匹配。 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const edits = [
  ['HOST','|| !(0, endpoint_1.isDeepSeekEndpoint)','|| false && !(0, endpoint_1.isDeepSeekEndpoint)'],
  ['PROVIDER',"status.provider !== 'deepseek' ||",''],
  ['MISSING','!status.keyConfigured','false'],
  ['STORAGE','!status.encryptionAvailable','false'],
  ['BROKEN',"let failure = 'unreadable'","let failure = 'network'"],
  ['BUSY','if (running)','if (false)'],
  ['SUCCESS',"? 'ok' : 'model'","? 'invalid' : 'model'"],
  ['REQUEST',"redirect: 'error'","redirect: 'follow'"],
  ['401','response.status === 401','false'],
  ['403','response.status === 403','false'],
  ['429','response.status === 429','false'],
  ['500',"return 'service';","return 'auth';"],
  ['ABSENT','m.id === status.model','m.id.startsWith(status.model)'],
  ['PARSE',"failure = 'invalid'","failure = 'network'"],
  ['SHAPE','!result.data.every','false && !result.data.every'],
  ['NETWORK',"failure = 'network'"," failure = 'invalid'"],
  ['TIMEOUT',"? 'timeout' : 'stale'","? 'network' : 'stale'"],
  ['STALE','running?.abort()','undefined']
]
const uiCases = ['DIRTY','LATE','AUTH','SUCCESS']
mkdirSync('tmp',{recursive:true})
const app = mkdtempSync(resolve('tmp','s29a2-red-'))
function run(ui,tag) {
  const args = ui ? ['scripts/verify-s29a2-ui.mjs',tag || '',app] : ['scripts/verify-s29a2.mjs',join(app,'verify')]
  const child = spawnSync(process.execPath,args,{encoding:'utf8',timeout:35000,windowsHide:true})
  if (child.error) throw child.error
  if (!tag) {
    assert.equal(child.status,0,child.stderr.slice(-600))
    console.log(child.stdout.trim())
    return
  }
  assert.equal(child.status,1,tag)
  assert.equal(child.stderr.match(/AssertionError \[ERR_ASSERTION\]: CHECK_CONNECT_(\w+)/)?.[1],tag,child.stderr.slice(-650))
  console.log('RED',ui?'UI':'core',tag)
}
try {
  for (const part of ['verify','main','preload','renderer']) cpSync(join('out',part),join(app,part),{recursive:true})
  const file = join(app,'verify/main/ai/connection.js')
  const src = readFileSync(file,'utf8')
  run(false)
  run(true)
  for (const [tag,from,to] of edits) {
    assert.equal(src.split(from).length,2,tag)
    writeFileSync(file,src.replace(from,to))
    try { run(false,tag) } finally { writeFileSync(file,src) }
  }
  for (const tag of uiCases) run(true,tag)
  run(false)
  run(true)
  console.log('PASS mutations',edits.length,'core +',uiCases.length,'UI')
} finally { rmSync(app,{recursive:true,force:true}) }
