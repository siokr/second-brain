/** 仅启动隔离 Electron，预置没有密钥的旧版设置。 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { withElectronFixture } from './electron-ui-fixture.mjs'
import kit from './fixtures/s24-search-ui-kit.cjs'

const { ROOT, boot, wait, click, shot, sleep } = kit
const original = JSON.stringify({provider:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-chat'})
await withElectronFixture({
  root:ROOT, app:process.argv[2] || ROOT, label:'s29-flash',
  seed:({userData})=>writeFileSync(join(userData,'ai-config.json'),original)
}, async (cdp,{userData})=>{
  await boot(cdp,1200,800)
  await click(cdp, `__q('.rail .nav-btn[title="设置"]')`, 'settings')
  await wait(cdp, "!!__t('cat-ai')", 'ready')
  await click(cdp,"__t('cat-ai')",'ai')
  await wait(cdp, "!!__q('.ai-field.grow input')",'model')
  await sleep(250)
  assert.equal(await cdp.evaluate("__q('.ai-field.grow input').value"),'deepseek-flash','CHECK_FLASH_UI')
  assert.equal(readFileSync(join(userData,'ai-config.json'),'utf8'),original,'CHECK_FLASH_DISK')
  assert.deepEqual(cdp.consoleErrors,[])
  await shot(cdp,'s29a1-flash.jpg')
  console.log('PASS S29A.1 settings',kit.state.shots)
})
