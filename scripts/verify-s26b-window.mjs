/** 用隔离的真实窗口检查角色同步、清空与重锁。仅使用现有 S24 虚构库，不启动语义模型。 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { withElectronFixture } from './electron-ui-fixture.mjs'
import kit from './fixtures/s24-search-ui-kit.cjs'
import seed from './fixtures/s24-search-ui-seed.cjs'

const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')

async function seedRoles(paths) {
  await seed.seedLocked(paths)
  const app = openAppDatabase(join(paths.userData, 'second-brain.db'))
  try {
    app.repos.roles.create({ name: '其他角色' })
  } finally {
    app.close()
  }
}

await withElectronFixture({
  root: kit.ROOT, label: 's26b-window', app: process.argv[2] || kit.ROOT, seed: seedRoles
}, async (cdp) => {
  await kit.boot(cdp, 1200, 780)
  await kit.wait(cdp, "__t('role-avatar').innerText.includes('S24')", 'initial role')
  const run = code => cdp.evaluate(`(async () => { const b = window.bridge; ${code} })()`)
  await run(`
    const r = (await b.listRoles()).find(r => r.name.includes('S24'))
    const pub = (await b.listBranches(r.id)).find(x => x.name === '公开分支')
    window.q = { branchIds: [pub.id], query: '湖边' }
    return true
  `)
  const probe = () => run(`
    const result = await b.qaSearch(q)
    if (!result.ok || !result.candidates.length) return false
    const c = result.candidates[0]
    window.source = { requestId: result.requestId, ref: c.ref }
    const v = await b.qaLocate(source)
    return v.ok && v.bodyMd.slice(v.start, v.end) === c.text && c.text.includes('湖边')
  `)
  const stale = () => run('return !(await b.qaLocate(source)).ok')
  const unlock = () => run(`return (await b.vaultUnlock(${JSON.stringify(seed.PW)})).ok`)
  assert.equal(await probe(), false, 'LOCKED')
  assert.equal(await unlock(), true)
  assert.equal(await probe(), true, 'SOURCE')
  await run('b.qaClear(); return true')
  assert.equal(await stale(), true, 'CLEAR')
  assert.equal(await probe(), true)
  await run('await b.vaultLock(); return true')
  await unlock()
  assert.equal(await stale(), true, 'RELOCK')
  assert.equal(await probe(), true)
  await kit.click(cdp, "__t('role-avatar')", 'open roles')
  await kit.wait(cdp, "!!__q('[role=option]:not(.current)')", 'other role')
  await kit.click(cdp, "__q('[role=option]:not(.current)')", 'select role')
  await kit.wait(cdp, "__t('role-avatar').innerText.includes('其他角色')", 'role changed')
  assert.equal(await stale(), true, 'ROLE')
  assert.equal(await probe(), false, 'OTHER_SCOPE')
  console.log('PASS real Electron QA: locked, source range, clear, relock, role change, old scope denied')
})
