/** 运行 npm run qa:build 后执行。本测试只读写隔离配置，模拟两条 HTTP 链路。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
const require = createRequire(import.meta.url)
const compiled = resolve(process.argv[2] || 'out/verify','main/ai')
const { AiConfigStore } = require(join(compiled,'config.js'))
const { requestQa } = require(join(compiled,'qa-transport.js'))
const { createChatClient } = require(join(compiled,'client.js'))
const { chatEndpoint } = require(join(compiled,'endpoint.js'))
const check = (ok,label) => assert.ok(ok,'CHECK_FLASH_' + label)
const official = 'https://api.deepseek.com'
const flash = 'deepseek-flash'
const old = {provider:'deepseek',baseUrl:official,model:'deepseek-chat',keyCipher:'ZGVtbw=='}
const safe = {isEncryptionAvailable:()=>true}
mkdirSync('tmp',{recursive:true})
const dir = mkdtempSync(resolve('tmp','s29a1-config-'))
const file = join(dir,'ai-config.json')
let network = 0
globalThis.fetch = async () => { network++; throw Error('offline') }

async function requests(config, special) {
  const calls = []
  let finish = 'stop'
  const mock = async (url,init) => {
    calls.push({url,...JSON.parse(init.body)})
    return Response.json({choices:[{finish_reason:finish,message:{content:'{"status":"insufficient","claims":[]}'}}]})
  }
  const endpoint = chatEndpoint(config.baseUrl)
  const input = {endpoint,model:config.model,question:'演示？',sources:[{ref:'S1',text:'虚构资料'}]}
  await requestQa(input,'demo',new AbortController().signal,mock)
  const client = createChatClient(config,'demo',mock)
  await client.complete([{role:'user',content:'示例'}])
  check(calls.length === 2 && calls.every(c=>c.url === endpoint && c.model === config.model),'TARGET')
  if (special) {
    check(calls.every(c=>c.thinking?.type === 'disabled'),'MODE')
    check(calls[0].max_tokens === 1024,'QA')
    check(calls[1].max_tokens === 8192,'DRAFT')
    finish = 'length'
    let truncated = false
    try { await client.complete([]) } catch (e) { truncated = e.message.includes('长度上限') }
    check(truncated,'TRUNCATE')
  } else {
    check(calls.every(c=>!('thinking' in c) && !('max_tokens' in c)),'COMPAT')
  }
}
try {
  check((await new AiConfigStore(dir,safe).status()).model === flash,'DEFAULT')
  for (const baseUrl of [official, official+'/v1/']) {
    const raw = JSON.stringify({...old,baseUrl})
    writeFileSync(file,raw)
    const store = new AiConfigStore(dir,safe)
    const current = await store.status()
    check(current.model === flash && current.keyConfigured && current.baseUrl === baseUrl,'MIGRATE')
    check(readFileSync(file,'utf8') === raw,'READONLY')
    await requests(current,true)
    await store.save({model:old.model})
    const saved = JSON.parse(readFileSync(file,'utf8'))
    check(saved.keyCipher === old.keyCipher && saved.model === flash,'SAVE')
  }
  for (const patch of [{provider:'openai'}, {baseUrl:official+'.invalid'}, {baseUrl:official+'/proxy'},
    {baseUrl:'http://api.deepseek.com'}, {baseUrl:'https://demo.invalid/v1',model:flash}, {model:'deepseek-v4-pro'}]) {
    const configured = {...old,...patch}
    writeFileSync(file,JSON.stringify(configured))
    const status = await new AiConfigStore(dir,safe).status()
    check(status.model === configured.model && status.baseUrl === configured.baseUrl,'CUSTOM')
    await requests(status,false)
  }
  check(network === 0,'OFFLINE')
  console.log('PASS FLASH 2 official routes, 6 compatibility cases, network=0')
} finally {
  rmSync(dir,{recursive:true,force:true})
}
