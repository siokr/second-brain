import { sleep } from './electron-ui-cdp.mjs'
import { withElectronFixture } from './electron-ui-fixture.mjs'
import { createRequire } from 'node:module'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRenderer, ref } from 'vue'
import { useEditorSave } from '../renderer/src/composables/useEditorSave.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
let passed = 0
const failures = []

function check(label, ok, detail = '') {
  if (ok) {
    passed += 1
    console.log(`✓ ${label}${detail ? ` — ${detail}` : ''}`)
  } else {
    failures.push(`${label}${detail ? ` — ${detail}` : ''}`)
    console.log(`✗ ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

const SOURCE = '抽卡'
const TARGET = '游玩记录'
const TITLE = '胡桃池抽卡记录'
const ORIGINAL_BODY = '80 抽，歪了一次七七。'
const OTHER = '小保底垫到 60 抽'
const SAVED_TITLE = '快捷键保存演示'

const { openAppDatabase } = require(join(ROOT, 'out/verify/main/db/index.js'))
let database
let HOLD
let PENDING
let entryId
function seedDatabase({ workspace, userData }) {
  database = join(userData, 'second-brain.db')
  HOLD = join(workspace, 'hold-update')
  PENDING = join(workspace, 'update-pending')
  const app = openAppDatabase(database)
  try {
    const { roles, branches, entries, templates } = app.repos
    const gamer = roles.create({ name: 'gamer', sort: 1 })
    const work = roles.create({ name: 'work', sort: 2 })
    const game = branches.create({ roleId: gamer.id, name: '游戏', sort: 1 })
    const genshin = branches.create({ roleId: gamer.id, parentId: game.id, name: '原神', sort: 1 })
    const gacha = branches.create({ roleId: gamer.id, parentId: genshin.id, name: SOURCE, sort: 1 })
    const target = branches.create({ roleId: gamer.id, parentId: genshin.id, name: TARGET, sort: 2 })
    branches.create({ roleId: work.id, name: '项目' })
    const tpl = templates.list().find((item) => item.name === '抽卡记录')
    entryId = entries.create({
      primaryBranchId: gacha.id,
      title: TITLE,
      bodyMd: ORIGINAL_BODY,
      roleIds: [gamer.id, work.id],
      templateId: tpl?.id ?? null,
      fields: { game: '原神', pulls: 80, got: true, mood: 3 }
    }).id
    entries.create({ primaryBranchId: gacha.id, title: OTHER, bodyMd: '以后只垫 60。', roleIds: [gamer.id] })
    entries.create({ primaryBranchId: target.id, title: '海灯节游玩记录', bodyMd: '在璃月看了烟花。', roleIds: [gamer.id] })
  } finally {
    app.close()
  }
}

let cdp
let db

const evaluate = (expression) => cdp.evaluate(expression)
const send = (method, params) => cdp.send(method, params)
const waitFor = (expression, ms) => cdp.waitFor(expression, ms)

const q = JSON.stringify
const select = (selector) => `document.querySelector(${q(selector)})`
const byText = (selector, name, label = null) =>
  `[...document.querySelectorAll(${q(selector)})].find(el => ${label ? `el.querySelector(${q(label)})` : 'el'}?.textContent.trim() === ${q(name)})`
const row = (scope, name) => byText(`${scope} .tree .row`, name, '.name')
const card = (name) => byText('.side .card', name, '.ct')
const tab = (name) => byText('[data-test="tabbar"] .tab', name, '.tab-label')
const saveButton = select('[data-test="editor-save"]')
const editorTitle = select('.title-input')
const editorBody = select('.body-input')
const saveStatus = `${select('.save-status')}?.textContent`
const activeTab = select('[data-test="tabbar"] .tab.on')
const crumb = `${select('.side .crumbs .cur')}?.textContent.trim()`

async function ready(expression) {
  if (!(await waitFor(expression, 3500))) throw new Error(`等待界面超时：${expression}`)
}

async function click(expression) {
  await ready(`(() => { const el = ${expression}; return el && !el.disabled })()`)
  await evaluate(`(() => {
    const el = ${expression}
    if (el instanceof HTMLElement) el.click()
    else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })()`)
}

async function fill(expression, value) {
  await ready(`Boolean(${expression})`)
  await evaluate(`(() => {
    const el = ${expression}
    el.value = ${q(value)}
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
}

async function browseBranch(name) {
  await click(row('.side', name))
  await ready(`${crumb} === ${q(name)}`)
}

async function openCard(name) {
  await click(card(name))
  await ready(`${editorTitle}?.value === ${q(name)}`)
}

function saveKey(options) {
  return evaluate(`(() => {
    const event = new KeyboardEvent('keydown', ${q({ key: 's', bubbles: true, cancelable: true, ...options })})
    ${editorTitle}.dispatchEvent(event)
    return event.defaultPrevented
  })()`)
}

function holdUpdate() {
  rmSync(PENDING, { force: true })
  writeFileSync(HOLD, '')
}

async function waitForUpdate(ms = 3500) {
  const deadline = Date.now() + ms
  while (!existsSync(PENDING) && Date.now() < deadline) await sleep(25)
  return existsSync(PENDING)
}

async function startDelayedSave() {
  holdUpdate()
  await click(saveButton)
  if (!(await waitForUpdate())) throw new Error('等待保存请求到达主进程超时')
}

async function finishDelayedSave(waitForButton = true) {
  rmSync(HOLD, { force: true })
  if (waitForButton) await ready(`!${saveButton}.disabled`)
}

function storedEntry() {
  const app = openAppDatabase(database)
  try {
    return app.repos.entries.get(entryId)
  } finally {
    app.close()
  }
}

async function verifyRequestLifetime() {
  const tab = { id: 'example' }
  const tabs = ref([tab])
  const activeTabId = ref(tab.id)
  const pending = Promise.withResolvers()
  let editor
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  const app = renderer.createApp({
    setup() {
      editor = useEditorSave(() => pending.promise, ref(true), ref(false), tabs, activeTabId, () => tabs.value[0])
      return () => null
    }
  })
  globalThis.window = new EventTarget()
  try {
    app.mount({})
    const save = editor.saveWithFeedback()
    tabs.value = []
    activeTabId.value = null
    // 复用 ID 来观察上一轮请求是否被误记到新的标签生命周期。
    tabs.value = [{ id: tab.id }]
    activeTabId.value = tab.id
    pending.resolve()
    const accepted = await save
    check('失效保存请求不可发布反馈', !accepted && editor.saveFeedback.value === null)
  } finally {
    app.unmount()
    delete globalThis.window
  }
}

async function main(session) {
  cdp = session
  await send('Page.enable'); await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false })
  await ready(`${crumb} && ${crumb} !== '未选分支'`)
  await browseBranch(SOURCE); await openCard(TITLE)
  check('顶部保存按钮', await evaluate(`Boolean(document.querySelector('[data-test="editor-save"]')?.closest('.ed-head'))`))
  check('属性入口存在且默认未打开属性表面', await evaluate(`Boolean(document.querySelector('[data-test="editor-properties-toggle"]')) &&
    !document.querySelector('[data-test="editor-properties-popover"]') && !document.querySelector('[data-test="editor-inspector"]')`))
  check('无底部保存条', await evaluate(`!document.querySelector('.editor .actions')`))
  const layout = await evaluate(`(() => { const h = document.querySelector('.ed-head').getBoundingClientRect(), b = document.querySelector('.body-input').getBoundingClientRect(), t = document.querySelector('.title-input'); return { height:h.height, gap:b.top-h.top, font:getComputedStyle(t).fontSize, expected:getComputedStyle(t).getPropertyValue('--fs-xl').trim() } })()`)
  check('标题栏与正文紧凑', layout.height <= 48 && layout.gap <= 55 && parseFloat(layout.font) <= 18, JSON.stringify(layout))
  async function screenshot(name) {
    if (!process.argv.includes('--screenshot')) return
    const shot = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: false })
    const data = Buffer.from(shot.result.data, 'base64')
    if (data.length > 102400) throw new Error(`截图超限：${data.length}`)
    writeFileSync(join(ROOT, 'docs/assets', name), data)
    console.log(`截图 ${name}: ${data.length} bytes`)
  }
  await screenshot('s16-editor-compact.png')
  await click(select('[data-test="editor-properties-toggle"]'))
  check('展开属性', await evaluate(`getComputedStyle(document.querySelector('[data-test="editor-properties"]')).display !== 'none'`))
  await screenshot('s16-editor-expanded.png')
  await send('Page.reload'); await ready(`${crumb} && ${crumb} !== '未选分支'`)
  check('属性刷新后保持展开', await evaluate(`getComputedStyle(document.querySelector('[data-test="editor-properties"]')).display !== 'none'`))
  await browseBranch(SOURCE); await openCard(TITLE)
  await fill(editorTitle, SAVED_TITLE)
  const prevented = await saveKey({ ctrlKey: true })
  const clean = await waitFor(`!${activeTab}?.querySelector('.dot')`, 5000)
  const stored = storedEntry()
  check('Ctrl+S 阻止默认并落库消除脏状态', prevented && clean && stored?.title === SAVED_TITLE, JSON.stringify({prevented,clean,title:stored?.title}))

  await fill(editorBody, '快捷键边界演示')
  holdUpdate()
  const composingPrevented = await saveKey({ ctrlKey: true, isComposing: true })
  const composingSaved = await waitForUpdate(350)
  check('输入法组字期间 Ctrl+S 不保存', !composingPrevented && !composingSaved && storedEntry()?.bodyMd === ORIGINAL_BODY)
  await finishDelayedSave()
  await fill(editorBody, '长按快捷键演示')
  holdUpdate()
  const repeatPrevented = await saveKey({ metaKey: true, repeat: true })
  const repeatSaved = await waitForUpdate(350)
  check('长按 Meta+S 阻止默认且不重复保存', repeatPrevented && !repeatSaved && storedEntry()?.bodyMd !== '长按快捷键演示')
  await finishDelayedSave()
  const metaPrevented = await saveKey({ metaKey: true })
  const metaSaved = await waitFor(`!${activeTab}?.querySelector('.dot')`, 5000)
  check('Meta+S 保存并消除脏状态', metaPrevented && metaSaved && storedEntry()?.bodyMd === '长按快捷键演示')

  await openCard(OTHER)
  await click(tab(SAVED_TITLE))
  await fill(editorBody, '切换标签期间保存的正文')
  await startDelayedSave()
  const busyMore = await evaluate(`(() => {
    const trigger = document.querySelector('[data-test="editor-menu"]')
    trigger?.click()
    return { disabled: trigger?.disabled, opened: Boolean(document.querySelector('[aria-label="更多编辑器操作"]')) }
  })()`)
  check('保存 busy 时更多入口禁用且菜单不可打开', busyMore.disabled && !busyMore.opened, JSON.stringify(busyMore))
  await click(tab(OTHER))
  check('B 不显示 A 的保存中提示', await evaluate(`${saveButton}.disabled && ${saveButton}.textContent.trim() === '保存'`))
  await finishDelayedSave()
  const recoveredEnabled = await evaluate(`!document.querySelector('[data-test="editor-menu"]')?.disabled`)
  await click(select('[data-test="editor-menu"]'))
  const recoveredOpened = await waitFor(`Boolean(document.querySelector('[aria-label="更多编辑器操作"]'))`, 500)
  await click(select('[data-test="editor-menu"]'))
  const recoveredMore = { enabled: recoveredEnabled, opened: recoveredOpened }
  check('保存完成后更多入口恢复可用', recoveredMore.enabled && recoveredMore.opened, JSON.stringify(recoveredMore))
  check('保存 A 成功后 B 不显示 A 的反馈', !(await evaluate(saveStatus)))
  await click(tab(SAVED_TITLE))
  check('切回 A 可看到自己的保存成功反馈', await evaluate(`${saveStatus} === '已保存'`))

  await fill(editorBody, '保存失败保留的正文')
  const { DatabaseSync } = require('node:sqlite')
  db = new DatabaseSync(database)
  db.exec("CREATE TRIGGER s16_fail BEFORE UPDATE ON entry BEGIN SELECT RAISE(FAIL, '演示保存失败'); END")
  await startDelayedSave()
  await click(tab(OTHER))
  await finishDelayedSave()
  check('保存 A 失败后 B 不显示 A 的错误', !(await evaluate(`document.body.textContent.includes('演示保存失败')`)))
  await click(tab(SAVED_TITLE))
  const failed = await evaluate(`({dirty:!!${activeTab}?.querySelector('.dot'), body:${editorBody}?.value, status:document.querySelector('.save-status')?.textContent})`)
  check('保存失败保留草稿与脏状态并显示原因', failed.dirty && failed.body === '保存失败保留的正文' && failed.status?.includes('演示保存失败') && !failed.status?.includes('已保存'), JSON.stringify(failed))
  check('保存失败不会显示已保存', await evaluate(`!document.querySelector('.save-status')?.textContent.includes('已保存')`))
  await click(`${activeTab}.querySelector('.tab-x')`)
  check('脏标签提供可访问确认表面并聚焦主操作', await evaluate(`(() => { const dialog = document.querySelector('[data-test="tab-close-ask"]'); return dialog?.getAttribute('role') === 'alertdialog' && dialog.getAttribute('aria-labelledby') && dialog.getAttribute('aria-describedby') && document.activeElement?.getAttribute('data-test') === 'tab-save-close' && dialog.querySelectorAll('button').length === 3 })()`))
  holdUpdate()
  await click(select('[data-test="tab-save-close"]'))
  if (!(await waitForUpdate())) throw new Error('等待保存并关闭的请求到达主进程超时')
  await finishDelayedSave()
  check('保存失败保留标签、确认表面和主操作焦点', await evaluate(`Boolean(${activeTab}?.querySelector('.dot')) && Boolean(document.querySelector('[data-test="tab-close-ask"]')) && document.activeElement?.getAttribute('data-test') === 'tab-save-close'`))
  await click(select('[data-test="tab-cancel-close"]'))
  check('取消保留脏标签并还焦原关闭按钮', await evaluate(`Boolean(${activeTab}?.querySelector('.dot')) && document.activeElement?.classList.contains('tab-x')`))
  db.exec('DROP TRIGGER s16_fail')
  await click(`${activeTab}.querySelector('.tab-x')`); await click(select('[data-test="tab-save-close"]'))
  const closed = await waitFor(`!${tab(SAVED_TITLE)}`, 5000)
  const after = storedEntry()
  check('保存后关闭写入并关闭', closed && after?.bodyMd === '保存失败保留的正文')
  check('保存后关闭不污染下一标签且聚焦新 active', await evaluate(`${activeTab} === ${tab(OTHER)} && !${saveStatus} && document.activeElement === ${activeTab}?.querySelector('[role="tab"]')`))
  await openCard(SAVED_TITLE); await fill(editorBody, '放弃的修改')
  await click(`${activeTab}.querySelector('.tab-x')`); await click(select('[data-test="tab-discard-close"]'))
  check('放弃关闭不写入并聚焦新 active', storedEntry()?.bodyMd === '保存失败保留的正文' && await evaluate(`!${tab(SAVED_TITLE)} && document.activeElement === ${activeTab}?.querySelector('[role="tab"]')`))

  await openCard(SAVED_TITLE); await fill(editorBody, '关闭标签期间保存的正文')
  await startDelayedSave()
  await click(`${activeTab}.querySelector('.tab-x')`); await click(select('[data-test="tab-discard-close"]'))
  await finishDelayedSave()
  const nextStatus = await evaluate(saveStatus)
  await openCard(SAVED_TITLE)
  check('关闭标签后丢弃迟到的保存反馈', !nextStatus && !(await evaluate(saveStatus)))

  await fill(editorBody, '切换角色期间保存的正文')
  await startDelayedSave()
  await click(select('[data-test="role-avatar"]'))
  await click(byText('.palette .item', 'work', '.nm'))
  await ready(`${crumb} === '项目' && !${activeTab}`)
  await finishDelayedSave(false)
  await click(select('[data-test="role-avatar"]'))
  await click(byText('.palette .item', 'gamer', '.nm'))
  await browseBranch(SOURCE); await openCard(SAVED_TITLE)
  await ready(`!${saveButton}.disabled`)
  check('角色切换清空标签后丢弃迟到的保存反馈', !(await evaluate(saveStatus)))
}
try {
  await verifyRequestLifetime()
  await withElectronFixture({
    root: ROOT,
    label: 's16-editor',
    app: join(ROOT, 'scripts/fixtures/s16-editor-main.cjs'),
    seed: seedDatabase,
    env: ({ workspace }) => ({ SECOND_BRAIN_EDITOR_TEST_CONTROLS: workspace }),
    acceptDialog: () => true
  }, async (session) => {
    try {
      await main(session)
    } finally {
      db?.close()
    }
  })
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
if (failures.length) { console.log(`S16 编辑器验收失败：${failures.length} 项`); process.exitCode = 1 } else if (!process.exitCode) console.log(`S16 编辑器验收：${passed}/${passed} 项通过`)
