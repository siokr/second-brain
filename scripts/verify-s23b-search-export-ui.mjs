import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

/**
 * S23B 第三片的界面验收：搜索面板与导出面板在锁定态下，
 * 「1 条敏感内容」与「2 条敏感内容」两个库的**界面文字必须逐字一致**。
 *
 * 只看文字不够——D51 说的泄漏出口就是「提示语」本身，
 * 所以两次真机跑出来的 warn / stats / message / reason 直接 deepEqual，
 * 再把允许的三个真实数字（命中数、扫描数、导出数）摘掉，剩下的不许有数字。
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ASSETS = join(ROOT, 'docs', 'assets')
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const { Vault } = require('../out/verify/main/crypto/vault.js')
const { VaultStore } = require('../out/verify/main/crypto/store.js')
const { lazyEntryCrypto } = require('../out/verify/main/vault/entry-crypto.js')

const PW = 'S23B搜索导出界面密码'
const J = JSON.stringify
const PUBLIC = ['公开标题甲-可见', '公开标题乙-可见']
const SECRETS = ['仅测试敏感标题甲-绝密', '仅测试敏感正文甲-绝密', '仅测试敏感标题乙-绝密', '仅测试敏感正文乙-绝密']

/** 隔离演示库：公开分支 2 条 + 加密分支 sensitiveCount 条敏感内容，写完即锁定 */
async function seed({ userData }, sensitiveCount) {
  const file = join(userData, 'second-brain.db')
  let vault = null
  const app = openAppDatabase(file, { crypto: lazyEntryCrypto(() => vault) })
  try {
    const { roles, branches, entries: es } = app.repos
    const role = roles.create({ name: '搜索导出验收角色' })
    const pub = branches.create({ roleId: role.id, name: '公开分支' })
    const sec = branches.create({ roleId: role.id, name: '加密分支', securityOverride: 'encrypted' })
    for (const title of PUBLIC) {
      es.create({ roleIds: [role.id], primaryBranchId: pub.id, title, bodyMd: '可见正文，含关键词 可见。', security: 'public' })
    }
    vault = new Vault(new VaultStore(userData), app.db)
    await vault.initialize(PW)
    for (let i = 0; i < sensitiveCount; i += 1) {
      es.create({
        roleIds: [role.id], primaryBranchId: sec.id, title: SECRETS[i * 2], bodyMd: SECRETS[i * 2 + 1],
        security: 'encrypted', fields: { secret: '仅测试敏感字段-绝密' }
      })
    }
    vault.lock()
  } finally {
    app.close()
  }
}

async function shot(cdp, name) {
  const captured = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: false })
  const bytes = Buffer.from(captured.result.data, 'base64')
  assert.equal(bytes[0], 0xff, `SHOT_JPEG_${name}`)
  assert.equal(bytes[1], 0xd8, `SHOT_JPEG_${name}`)
  assert.ok(bytes.length > 5000 && bytes.length < 100000, `SHOT_SIZE_${name}: ${bytes.length}`)
  mkdirSync(ASSETS, { recursive: true })
  writeFileSync(join(ASSETS, name), bytes)
  return bytes.length
}

const norm = (text) => (text ?? '').replace(/\s+/g, ' ').trim()

/** 只读面板自身的文字：路径行天然带序号，不参与比较 */
const READ_PANELS = [
  "(()=>{const s=__q('.search'), e=__q('.export'), t=(el)=>el?el.textContent.trim():'';",
  "return {",
  /* 不完整时提示语本身就渲染在 warn-box 里，所以 warn 就是完整的对外文案 */
  "  search: s && { warn: t(s.querySelector('.result .warn-box')),",
  "    stats: t(s.querySelector('.stats')),",
  "    hits: [...s.querySelectorAll('.hit .hit-title')].map((el)=>el.textContent.trim()) },",
  "  export: e && { warn: t(e.querySelector('.warn-box')), message: t(e.querySelector('.result .ok-text, .result .warn-text')),",
  "    reason: t(e.querySelector('.result .error, .result .error-hint')), hasPath: !!e.querySelector('.result .hint') }",
  "}})()"
].join('')

function readPanels(cdp) {
  return cdp.evaluate(READ_PANELS)
}

async function runScenario(label, sensitiveCount, capture) {
  let panels = null
  let shots = {}
  await withElectronFixture({
    root: ROOT,
    label,
    app: join(ROOT, 'scripts/fixtures/s23b-save-electron.cjs'),
    seed: (paths) => seed(paths, sensitiveCount),
    env: ({ workspace }) => ({ S23B_SAVE_DIR: workspace })
  }, async (cdp) => {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 760, deviceScaleFactor: 1, mobile: false })
    await cdp.evaluate(`Object.assign(window,{__q:(s)=>document.querySelector(s),__qa:(s)=>[...document.querySelectorAll(s)]});true`)
    assert.ok(await cdp.waitFor(`!!__q('[data-nav="search"]')`, 15000), 'APP_READY')

    /* ① 搜索面板：锁定态下搜关键词 '可见'，只应命中 2 条公开内容 */
    await cdp.evaluate(`__q('[data-nav="search"]').click()`)
    assert.ok(await cdp.waitFor(`!!__q('.search .field input')`, 6000), 'SEARCH_PANEL')
    await cdp.evaluate(`(()=>{const el=__q('.search .field input');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,'可见');el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await cdp.evaluate(`__q('.search .btn-primary').click()`)
    assert.ok(await cdp.waitFor(`!!__q('.search .result .warn-box')`, 8000), 'SEARCH_RESULT')
    panels = await readPanels(cdp)
    assert.equal(panels.search.warn.includes('这份结果不完整'), true, 'SEARCH_WARN_VISIBLE')
    assert.equal(panels.search.warn.includes('解锁后重试'), true, 'SEARCH_UNLOCK_HINT')
    assert.deepEqual([...panels.search.hits].sort(), [...PUBLIC].sort(), 'SEARCH_ONLY_PUBLIC_HITS')
    if (capture) {
      shots.search = await shot(cdp, 's23b-locked-search.jpg')
    }

    /* ② 导出面板：Markdown 明文导出过一次二次确认，走真实主进程写盘 */
    await cdp.evaluate(`__q('[data-nav="export"]').click()`)
    assert.ok(await cdp.waitFor(`!!__q('.export .btn-primary')`, 8000), 'EXPORT_PANEL')
    assert.ok(await cdp.waitFor(`!!__q('.export .warn-box')`, 4000), 'EXPORT_LOCK_WARN')
    await cdp.evaluate(`__q('.export .btn-primary').click()`)
    assert.ok(await cdp.waitFor(`!!__q('.export .confirm-box .btn-danger')`, 4000), 'EXPORT_CONFIRM')
    await cdp.evaluate(`__q('.export .confirm-box .btn-danger').click()`)
    assert.ok(await cdp.waitFor(`!!__q('.export .result .warn-text')`, 20000), 'EXPORT_RESULT')
    const after = await readPanels(cdp)
    assert.equal(after.export.reason.includes('这份导出不完整'), true, 'EXPORT_REASON_VISIBLE')
    assert.equal(after.export.hasPath, true, 'EXPORT_PATH_SHOWN')
    panels = { search: panels.search, export: after.export }
    if (capture) {
      shots.export = await shot(cdp, 's23b-locked-export.jpg')
      /* 面板文字不许带出任何敏感串 */
      const body = await cdp.evaluate(`document.body.textContent+'\\n'+document.body.innerHTML`)
      assert.deepEqual(SECRETS.filter((token) => body.includes(token)), [], 'NO_SECRET_IN_DOM')
    }
    assert.equal(cdp.consoleErrors.length, 0, `CONSOLE_ERRORS: ${cdp.consoleErrors.join(' / ')}`)
  })
  const stable = JSON.parse(JSON.stringify(panels))
  /* 两条公开条目常在同一毫秒创建，命中按 createdAt 倒序时先后并不稳定；
   * 这里比的是「命中集合」，不比顺序。 */
  stable.search.hits = [...stable.search.hits].sort()
  stable.search.warn = norm(stable.search.warn)
  stable.search.stats = norm(stable.search.stats)
  stable.export.warn = norm(stable.export.warn)
  stable.export.message = norm(stable.export.message)
  stable.export.reason = norm(stable.export.reason)
  return { panels: stable, shots }
}

/** 摘掉界面上真能看的三个数，剩下的数字都算泄漏 */
function expectNoExtraCount(text, label) {
  assert.ok(text, `${label}: empty`)
  const stripped = text
    .replace(/找到 \d+ 条/g, '找到 N 条')
    .replace(/搜索了 \d+ 条/g, '搜索了 N 条')
    .replace(/已导出 \d+ 条/g, '已导出 N 条')
  assert.ok(!/\d/.test(stripped), `${label}: must not contain extra numbers, got ${text}`)
}

const one = await runScenario('s23b-search-export-ui-one', 1, false)
const two = await runScenario('s23b-search-export-ui-two', 2, true)

assert.deepEqual(two.panels, one.panels, 'locked UI text must be identical for 1 and 2 sensitive entries')
for (const [label, text] of [
  ['search warn', two.panels.search.warn],
  ['search stats', two.panels.search.stats],
  ['export warn', two.panels.export.warn],
  ['export message', two.panels.export.message],
  ['export reason', two.panels.export.reason]
]) {
  expectNoExtraCount(text, label)
}
assert.equal(two.panels.export.message.includes('没有导全'), true, 'EXPORT_MESSAGE_INCOMPLETE')

console.log('PASS s23b search/export locked UI', J({
  search: two.panels.search,
  export: two.panels.export,
  screenshots: { 's23b-locked-search.jpg': two.shots.search, 's23b-locked-export.jpg': two.shots.export }
}, null, 2))
