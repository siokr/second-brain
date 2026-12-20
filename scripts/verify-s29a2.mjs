/** 构建后运行。只允许注入的模拟 GET，测试配置没有任何真实凭据。 */
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { createConnectionTest } = require(resolve(process.argv[2] || 'out/verify','main/ai/connection.js'))
const status = { provider:'deepseek',baseUrl:'https://api.deepseek.com/v1/',model:'deepseek-flash',
  keyConfigured:true,encryptionAvailable:true }
let reads = 0, calls = 0, seen, mode
const store = {
  status:async()=>({...status}),
  readApiKey:async()=>{
    reads++
    if (mode === 'broken') throw Error('private')
    return 'synthetic'
  }
}
const mock = async (url,init)=>{
  calls++
  seen = {url,init}
  if (mode === 'network') throw Error('private')
  if (mode === 'timeout') return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error())))
  if (typeof mode === 'number') return new Response('private',{status:mode})
  if (mode === 'parse') return new Response('not-json')
  if (mode === 'shape') return Response.json({data:[{}]})
  return Response.json({data:[{id:mode === 'absent'?'deepseek-flash-extra':'deepseek-flash'}]})
}
let checks = 0
function check(ok,label) { assert.ok(ok,'CHECK_CONNECT_'+label); checks++ }
const probe = createConnectionTest(store,mock,100)
for (const [patch,code,label] of [
  [{baseUrl:'https://api.deepseek.com.invalid'},'unsupported','HOST'],
  [{provider:'openai'},'unsupported','PROVIDER'],
  [{keyConfigured:false},'missing','MISSING'],
  [{encryptionAvailable:false},'unreadable','STORAGE']
]) {
  const saved = {...status}
  Object.assign(status,patch)
  check(await probe.test() === code && reads === 0 && calls === 0,label)
  Object.assign(status,saved)
}
mode = 'broken'
check(await probe.test() === 'unreadable' && calls === 0,'BROKEN')
mode = 'valid'
const first = probe.test()
check(await probe.test() === 'busy','BUSY')
check(await first === 'ok' && calls === 1,'SUCCESS')
const {url,init} = seen
check(url === 'https://api.deepseek.com/models' && init.method === 'GET' && !init.body &&
  init.redirect === 'error' && init.credentials === 'omit' && init.headers.authorization === 'Bearer synthetic','REQUEST')
for (const [input,code] of [[401,'auth'],[403,'forbidden'],[429,'rate'],[500,'service'],
  ['absent','model'],['parse','invalid'],['shape','invalid'],['network','network'],['timeout','timeout']]) {
  const before = calls
  mode = input
  check(await probe.test() === code && calls === before+1,String(input).toUpperCase())
}
mode = 'valid'
const pending = probe.test()
const count = calls
probe.invalidate()
check(await pending === 'stale' && calls === count,'STALE')
console.log('PASS connection',checks,'checks, mock HTTP only')
