import { connectToChildElectron, sleep } from './electron-ui-cdp.mjs'
import { withElectronFixture } from './electron-ui-fixture.mjs'
import { createRequire } from 'node:module'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyTabSafety } from './verify-s16-tab-safety.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const instanceName = process.argv.find(arg => arg.startsWith('--fixture-probe='))?.split('=')[1]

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
const BODY = '80 抽，歪了一次七七。\n\n复盘：把这条记录移到「游玩记录」。'
const OTHER = '小保底垫到 60 抽'
const NEW_TITLE = '新建演示记忆'
const DELETE_TITLE = '已核对的旧抽卡计划'
const PENDING_DELETE_TITLE = '已归档的旧抽卡计划'

/* 独立演示库。目标分支预置一条记忆，用来检查切换后列表确实刷新。 */
const { openAppDatabase } = require(join(ROOT, 'out/verify/main/db/index.js'))
let database
let targetId
let entryId
function seedDatabase({ userData }) {
  database = join(userData, 'second-brain.db')
  const app = openAppDatabase(database)
  try {
    const { roles, branches, entries, templates } = app.repos
    const gamer = roles.create({ name: instanceName ?? 'gamer', sort: 1 })
    const work = roles.create({ name: 'work', sort: 2 })
    const game = branches.create({ roleId: gamer.id, name: '游戏', sort: 1 })
    const genshin = branches.create({ roleId: gamer.id, parentId: game.id, name: '原神', sort: 1 })
    const gacha = branches.create({ roleId: gamer.id, parentId: genshin.id, name: SOURCE, sort: 1 })
    targetId = branches.create({ roleId: gamer.id, parentId: genshin.id, name: TARGET, sort: 2 }).id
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
    for (const title of [DELETE_TITLE, PENDING_DELETE_TITLE]) {
      entries.create({ primaryBranchId: gacha.id, title, bodyMd: '旧计划', roleIds: [gamer.id] })
    }
    entries.create({ primaryBranchId: targetId, title: '海灯节游玩记录', bodyMd: '在璃月看了烟花。', roleIds: [gamer.id] })
  } finally {
    app.close()
  }
}

let cdp
const dialogs = []
let acceptDialog = true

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
const picker = select('[data-test="branch-picker"]')
const saveButton = select('[data-test="editor-save"]')
const editorTitle = select('.title-input')
const editorBody = select('.body-input')
const activeTab = select('[data-test="tabbar"] .tab.on')
const crumb = `${select('.side .crumbs .cur')}?.textContent.trim()`
const tree = `${select('.side .tree-part')}?.getBoundingClientRect().height > 0`
const activeBranch = `${select('.float-tree .row.on .name')}?.textContent.trim()`
const visibleBranch = `${picker}?.textContent.trim()`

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

async function state() {
  return evaluate(`({
    tree: ${tree},
    crumb: ${crumb},
    cards: [...document.querySelectorAll('.side .card .ct')].map(el => el.textContent.trim()),
    active: ${activeTab}?.querySelector('.tab-label')?.textContent.trim(),
    tabs: document.querySelectorAll('[data-test="tabbar"] .tab').length,
    branch: ${visibleBranch},
    body: ${editorBody}?.value,
    dirty: Boolean(${activeTab}?.querySelector('.dot'))
  })`)
}

async function main(session, { workspace, endpoint }) {
  cdp = session
  await send('Page.enable')
  await send('Runtime.enable')
  if (instanceName) {
    if (!(await waitFor("window.bridge && typeof window.bridge.listRoles === 'function'", 9000))) {
      throw new Error('并行 Electron 窗口的 preload bridge 未就绪')
    }
    const roles = await evaluate('window.bridge.listRoles()')
    check('并行 Electron 连接自己的窗口', roles[0]?.name === instanceName, JSON.stringify({ expected: instanceName, actual: roles[0]?.name }))
    let rejection
    try {
      const foreign = await connectToChildElectron({ ...endpoint, pid: process.pid })
      foreign.close()
    } catch (error) {
      rejection = error.message
    }
    check('拒绝来自非预期进程的调试端点', rejection?.startsWith('拒绝连接其它 Electron 进程'), rejection)
    await sleep(1000)
    return
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false })
  await ready(`${crumb} && ${crumb} !== '未选分支'`)
  await click(select('[data-test="editor-properties-toggle"]'))
  await browseBranch(TARGET)
  await openCard('海灯节游玩记录')
  await browseBranch(SOURCE)
  await openCard(OTHER)
  await openCard(TITLE)
  await fill(editorBody, BODY)
  await browseBranch(TARGET)
  await ready(`Boolean(${card('海灯节游玩记录')})`)
  const preserved = await state()
  check('浏览分支保留展开、标签、正文和脏状态',
    preserved.tree && preserved.active === TITLE && preserved.body === BODY && preserved.tabs === 3 &&
    preserved.dirty && preserved.branch === SOURCE && dialogs.length === 0,
    JSON.stringify({ ...preserved, dialogs }))
  if (preserved.active !== TITLE) return

  await browseBranch(SOURCE)
  await ready(`Boolean(${card(TITLE)})`)
  await fill(editorBody, ORIGINAL_BODY)
  await ready(`!${activeTab}?.querySelector('.dot')`)
  await click(picker)
  const highlighted = await evaluate(activeBranch)
  check('浮层高亮打开条目的归属分支', highlighted === SOURCE, highlighted)
  const beforePick = await state()
  await click(row('.float-tree', TARGET))
  const picked = await state()
  check('编辑器目标选择不改变浏览分支和标签',
    picked.crumb === SOURCE && picked.branch === TARGET && picked.tabs === 3 && picked.active === TITLE &&
    picked.body === ORIGINAL_BODY && picked.dirty && JSON.stringify(picked.cards) === JSON.stringify(beforePick.cards),
    JSON.stringify(picked))
  if (picked.branch !== TARGET) return

  await click(picker)
  const nextHighlight = await evaluate(activeBranch)
  check('仅改分支就标脏，重新打开浮层高亮待保存目标', picked.dirty && nextHighlight === TARGET, nextHighlight)
  await click(select('.float-tree .close'))
  await click(tab(OTHER))
  const sibling = await state()
  await click(tab(TITLE))
  const returned = await state()
  check('切换标签后各自持有分支', sibling.branch === SOURCE && returned.branch === TARGET && returned.dirty,
    `${sibling.branch} → ${returned.branch}`)

  await click(select('[data-test="inspector-toggle"]'))
  const refPicker = select('.inspector [role="combobox"][aria-label="挂到哪个分支"]')
  const refBranches = () => evaluate(`[...document.querySelectorAll('[role="listbox"] [role="option"] .label')].map(el => el.textContent.trim())`)
  await click(refPicker)
  const beforeSaveRefs = await refBranches()
  check('保存前检查器使用已保存分支', beforeSaveRefs.includes(TARGET) && !beforeSaveRefs.includes(SOURCE), beforeSaveRefs.join(' / '))
  await click(refPicker)

  await fill(editorBody, BODY)
  await click(saveButton)
  await ready(`!${activeTab}?.querySelector('.dot') && !(${card(TITLE)})`)
  const saved = await state()
  const app = openAppDatabase(database)
  try {
    const stored = app.repos.entries.get(entryId)
    check('保存移动落库、标签保留且变干净',
      stored?.primaryBranchId === targetId && stored.bodyMd === BODY && saved.active === TITLE &&
      saved.tabs === 3 && !saved.dirty && saved.branch === TARGET && saved.body === BODY,
      JSON.stringify({ ...saved, storedInTarget: stored?.primaryBranchId === targetId }))
  } finally {
    app.close()
  }
  check('保存后源分支列表移除该条目', saved.crumb === SOURCE && saved.cards.includes(OTHER) && !saved.cards.includes(TITLE), JSON.stringify(saved.cards))
  await click(refPicker)
  const afterSaveRefs = await refBranches()
  check('保存后检查器排除已移动到的目标分支', afterSaveRefs.includes(SOURCE) && !afterSaveRefs.includes(TARGET), afterSaveRefs.join(' / '))
  await click(refPicker)
  if (process.argv.includes('--screenshot') && failures.length === 0) {
    const screenshot = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: false })
    const data = Buffer.from(screenshot.result.data, 'base64')
    if (data.length > 100 * 1024) throw new Error(`证据截图超限（${data.length} 字节）`)
    writeFileSync(join(ROOT, 'docs/assets/s16-state-branch-move.png'), data)
    console.log(`已实拍 docs/assets/s16-state-branch-move.png（${data.length} 字节）`)
  }
  await browseBranch(TARGET)
  await ready(`Boolean(${card(TITLE)})`)
  const atTarget = await state()
  check('浏览目标分支后列表显示移动的条目，原标签仍激活', atTarget.cards.includes(TITLE) && atTarget.active === TITLE && atTarget.tabs === 3, JSON.stringify(atTarget))

  await click(select('[data-test="act-new"]'))
  const blank = await state()
  check('新标签从浏览分支取得初始目标', blank.branch === TARGET && blank.active === '未命名' && blank.tabs === 4 && !blank.dirty, JSON.stringify(blank))
  await fill(editorTitle, NEW_TITLE)
  await browseBranch(SOURCE)
  await ready(`Boolean(${card(OTHER)})`)
  await click(saveButton)
  await ready(`!${activeTab}?.querySelector('.dot') && ${activeTab}?.dataset.test !== 'tab-new'`)
  const created = await state()
  const fresh = openAppDatabase(database)
  try {
    const stored = fresh.repos.entries.listByBranch(targetId).find(entry => entry.title === NEW_TITLE)
    check('新建保存使用草稿目标并保留标签', Boolean(stored) && created.active === NEW_TITLE &&
      created.crumb === SOURCE && created.branch === TARGET && created.tabs === 4 && !created.dirty &&
      !created.cards.includes(NEW_TITLE), JSON.stringify(created))
  } finally {
    fresh.close()
  }

  await click(select('[data-nav="search"]'))
  await fill(select('.search input[placeholder="输入关键词…"]'), TITLE)
  await click(select('.search .btn-primary'))
  await click(byText('.search .hit', TITLE, '.hit-title'))
  await ready(`${crumb} === ${q(TARGET)} && ${editorTitle}?.value === ${q(TITLE)}`)
  const fromSearch = await state()
  check('搜索打开移动后的条目并复用原标签', fromSearch.active === TITLE && fromSearch.tabs === 4 && fromSearch.branch === TARGET,
    JSON.stringify(fromSearch))

  await click(select('[data-nav="graph"]'))
  await click(byText('.graph .node', SOURCE, 'text'))
  await ready(`${crumb} === ${q(SOURCE)}`)
  const fromGraph = await state()
  check('从关系图切浏览分支保留编辑标签', fromGraph.active === TITLE && fromGraph.tabs === 4 && fromGraph.branch === TARGET,
    JSON.stringify(fromGraph))

  await fill(editorBody, '角色切换确认演示')
  const roleButton = select('[data-test="role-avatar"]')
  const workRole = byText('.palette .item', 'work', '.nm')
  acceptDialog = false
  await click(roleButton)
  await click(workRole)
  const declined = await state()
  check('取消切换角色后保留标签和脏稿', dialogs.length === 1 && declined.tabs === 4 && declined.active === TITLE && declined.dirty,
    JSON.stringify(declined))
  acceptDialog = true
  await click(roleButton)
  await click(workRole)
  await ready(`${crumb} === '项目'`)
  const switched = await state()
  check('确认切换角色后清空标签', dialogs.length === 2 && switched.tabs === 0 && switched.body === '', JSON.stringify(switched))

  await fill(editorTitle, '从空编辑器直接新建')
  const implicitDraft = await state()
  check('从空编辑器起草时立即拥有自己的脏标签', implicitDraft.tabs === 1 && implicitDraft.active === '从空编辑器直接新建' &&
    implicitDraft.branch === '项目' && implicitDraft.dirty, JSON.stringify(implicitDraft))
  await click(saveButton)
  await ready(`${activeTab}?.dataset.test && ${activeTab}?.dataset.test !== 'tab-new'`)
  const implicitNew = await state()
  check('直接在空编辑器录入并保存后生成标签', implicitNew.tabs === 1 && implicitNew.active === '从空编辑器直接新建' &&
    implicitNew.branch === '项目' && !implicitNew.dirty, JSON.stringify(implicitNew))

  await click(roleButton)
  await click(byText('.palette .item', 'gamer', '.nm'))
  await browseBranch(SOURCE)
  await verifyTabSafety({
    evaluate, send, ready, click, fill, state, check, openCard, tab, card,
    source: SOURCE, target: TARGET, other: OTHER, deleteTitle: DELETE_TITLE, pendingTitle: PENDING_DELETE_TITLE,
    holdDelete: () => writeFileSync(join(workspace, 'hold-remove'), ''),
    deletePending: () => existsSync(join(workspace, 'remove-pending')),
    releaseDelete: () => rmSync(join(workspace, 'hold-remove'), { force: true }),
    screenshotPath: process.argv.includes('--tabs-screenshot') && !failures.length ? join(ROOT, 'docs/assets/s16-tabs-safe.png') : null
  })
}
try {
  await withElectronFixture({
    root: ROOT,
    label: 's16-state',
    app: join(ROOT, 'scripts/fixtures/s16-editor-main.cjs'),
    seed: seedDatabase,
    env: ({ workspace }) => ({ SECOND_BRAIN_EDITOR_TEST_CONTROLS: workspace }),
    acceptDialog: ({ message }) => {
      dialogs.push(message)
      return acceptDialog
    },
    onCleanup: ({ exited, workspace }) => check('Electron 已退出且临时验收目录已清理', exited && !existsSync(workspace))
  }, async (session, paths) => {
    await main(session, paths)
    check('渲染进程无异常或 console.error', session.consoleErrors.length === 0, session.consoleErrors.join(' / '))
  })
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
if (failures.length) { console.log(`S16 状态验收失败：${failures.length} 项`); process.exitCode = 1 } else if (!process.exitCode) console.log(`S16 状态验收：${passed}/${passed} 项通过`)
