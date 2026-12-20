/** 真实设置页、IPC 与加密保存。仅副本替换 HTTP，不接受真实配置。 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { withElectronFixture } from './electron-ui-fixture.mjs'
import kit from './fixtures/s24-search-ui-kit.cjs'
const { ROOT, boot, wait, click, fill, shot, sleep } = kit
const fault = process.argv[2]
mkdirSync(resolve('tmp'),{recursive:true})
const app = mkdtempSync(resolve('tmp','s29a2-ui-'))
async function models(url,init) {
  if (url !== 'https://api.deepseek.com/models' || init.method !== 'GET' || init.body ||
      init.headers.authorization !== 'Bearer offline-only') return new Response(null,{status:401})
  await new Promise(resolve=>setTimeout(resolve,350))
  return Response.json({data:[{id:'deepseek-flash'}]})
}
try {
  for (const part of ['main','preload','renderer']) cpSync(join(process.argv[3] || 'out',part),join(app,part),{recursive:true})
  writeFileSync(join(app,'package.json'),JSON.stringify({name:'second-brain',version:'0.1.0',main:'main/index.js'}))
  const main = join(app,'main/index.js')
  writeFileSync(main,'globalThis.fetch = '+models.toString()+';\n'+readFileSync(main,'utf8'))
  if (fault) {
    const dir = join(app,'renderer/assets')
    const file = join(dir,readdirSync(dir).find(n=>/^index-.*\.js$/.test(n)))
    const code = readFileSync(file,'utf8')
    const [from,to] = {
      DIRTY:['checking.value || !!testHint.value','checking.value'],
      LATE:['if (ticket === version) connection.value = code;', 'connection.value = code;'],
      AUTH:['connection.value = code;', 'connection.value = "ok";'],
      SUCCESS:['connection.value = code;', 'connection.value = code === "ok" ? "auth" : code;']
    }[fault]
    assert.equal(code.split(from).length,2)
    writeFileSync(file,code.replace(from,to))
  }
  await withElectronFixture({root:ROOT,app,label:'s29a2'},async cdp=>{
    const read = cdp.evaluate
    const test = "__t('ai-test')"
    const result = "__t('ai-test-result').innerText"
    const key = '.ai-field input[type=password]'
    const model = '.ai-field.grow input'
    const press = () => click(cdp,test,'test')
    async function save(value) {
      await fill(cdp,key,value,'key')
      assert.ok(await read(test+".disabled && "+result+".includes('保存更改')"),'CHECK_CONNECT_DIRTY')
      await click(cdp,"__q('.ai-actions .btn-primary')",'save')
      await wait(cdp,'!'+test+'.disabled','saved')
    }
    await boot(cdp,1100,740)
    await click(cdp,`__q('.rail .nav-btn[title="设置"]')`,'settings')
    await wait(cdp,"!!__t('cat-ai')",'ready')
    await click(cdp,"__t('cat-ai')",'ai')
    await wait(cdp,'!!'+test,'ready')
    await save('rejected-demo')
    await press()
    await wait(cdp,'!'+test+'.disabled','done')
    assert.ok(await read(result+".includes('密钥验证失败')"),'CHECK_CONNECT_AUTH')
    if (!fault) await shot(cdp,'s29a2-auth.jpg')
    await save('offline-only')
    await press()
    await wait(cdp,test+".innerText.includes('测试中')",'busy')
    await fill(cdp,model,'changed','change')
    await fill(cdp,model,'deepseek-flash','restore')
    await wait(cdp,'!'+test+'.disabled','idle')
    assert.ok(await read('!'+result+".includes('连接成功')"),'CHECK_CONNECT_LATE')
    await press()
    await wait(cdp,'!'+test+'.disabled','done')
    assert.ok(await read(result+".includes('连接成功')"),'CHECK_CONNECT_SUCCESS')
    await sleep(150)
    if (!fault) await shot(cdp,'s29a2-connected.jpg')
    assert.deepEqual(cdp.consoleErrors,[])
    console.log('PASS connection Electron',kit.state.shots)
  })
} finally { rmSync(app,{recursive:true,force:true}) }
