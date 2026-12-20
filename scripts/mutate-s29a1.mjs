/** 变异只改 tmp 中构建副本，失败必须来自指定断言。 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const changes = [
  ['DEFAULT','config','model: ai_1.DEEPSEEK_FLASH\n',"model: 'deepseek-chat'\n"],
  ['MIGRATE','config',"config.model === 'deepseek-chat'",'false'],
  ['READONLY','config','this.cache = migrateModel({',"require('node:fs').appendFileSync(this.file,' '); this.cache = migrateModel({"],
  ['SAVE','config','let keyCipher = current.keyCipher;', 'let keyCipher;'],
  ['CUSTOM','config',"config.provider === 'deepseek' &&",''],
  ['TARGET','client','model: config.model,',"model: 'wrong',"],
  ['MODE','endpoint',"type: 'disabled'","type: 'enabled'"],
  ['QA','endpoint','? 1024 :','? 32000 :'],
  ['DRAFT','endpoint',': 8192',': 32000'],
  ['COMPAT','endpoint','|| !isDeepSeekEndpoint(endpoint)',''],
  ['TRUNCATE','client',"finish_reason === 'length'","finish_reason === 'ignored'"],
  ['OFFLINE','client','const url =','await fetch().catch(()=>{}); const url ='],
  ['UI','app','config.model === "deepseek-chat"','false'],
  ['DISK','app','function migrateModel(config) {',`function migrateModel(config) {
    require("node:fs").appendFileSync(require("node:path").join(process.env.SECOND_BRAIN_USER_DATA,"ai-config.json")," ");`]
]
mkdirSync('tmp',{recursive:true})
const dir = mkdtempSync(resolve('tmp','s29a1-mut-'))
function run(ui,tag) {
  const result = spawnSync(process.execPath,[ui?'scripts/verify-s29a1-ui.mjs':'scripts/verify-s29a1.mjs',
    ui?dir:join(dir,'verify')],{encoding:'utf8',timeout:45000,windowsHide:true})
  if (result.error) throw result.error
  if (!tag) {
    assert.equal(result.status,0,result.stderr.slice(-750))
    console.log(result.stdout.trim())
    return
  }
  assert.equal(result.status,1,tag)
  assert.equal(result.stderr.match(/AssertionError \[ERR_ASSERTION\]: CHECK_FLASH_(\w+)/)?.[1],tag,result.stderr.slice(-700))
  console.log('RED',tag)
}
try {
  for (const part of ['verify','main','preload','renderer']) cpSync(join('out',part),join(dir,part),{recursive:true})
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'second-brain',version:'0.1.0',main:'main/index.js'}))
  run(false)
  run(true)
  for (const [label,part,from,to] of changes) {
    const ui = part === 'app'
    const file = ui ? join(dir,'main/index.js') : join(dir,'verify/main/ai',part+'.js')
    const src = readFileSync(file,'utf8').replaceAll('\r\n','\n')
    assert.equal(src.split(from).length,2,label)
    writeFileSync(file,src.replace(from,to))
    try { run(ui,label) } finally { writeFileSync(file,src) }
  }
  run(false)
  run(true)
  console.log('PASS S29A.1 mutations ' + changes.length + '/' + changes.length)
} finally {
  rmSync(dir,{recursive:true,force:true})
}
