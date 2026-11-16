import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectToElectron, sleep, stopElectron } from './electron-ui-cdp.mjs'
import { verifyEditorControls } from './verify-s16-editor-controls.mjs'
import { removeWorkspace, verifyControlsCleanup, withControlsCleanup } from './s16-controls-cleanup.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TMP = join(ROOT, 'tmp')
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const PORT = 9489
const BRANCH = '读书笔记'
const EMPTY = '待整理'
const PARENT = '学习'
const CHILD = '随手摘录'
const REF_ONLY = '交叉索引'
const CHANGED = '稍后归档'
const TITLE = '交互设计摘录'
const q = JSON.stringify
const select = (selector) => `document.querySelector(${q(selector)})`
const rows = '[data-test="mem-tree"] .row:not(.root-drop)'
const row = (name) => `[...document.querySelectorAll(${q(rows)})].find(row => row.querySelector('.name')?.textContent.trim() === ${q(name)})`
const trigger = (name) => `${row(name)}?.querySelector('[data-test="branch-menu"]')`
const crumb = `${select('.side .crumbs .cur')}?.textContent.trim()`
const menu = '[data-test="branch-menu-popup"]'
const item = (name) => `[...document.querySelectorAll('${menu} [role="menuitem"]')].find(item => item.textContent.trim() === ${q(name)})`
const dialogs = []
let accept = false
let beforeConfirm
let passed = 0
let failed = 0

function check(label, ok, details = '') {
  if (ok) passed += 1
  else failed += 1
  console.log(`${ok ? '✓' : '✗'} ${label}${details ? ` — ${details}` : ''}`)
}

function seed(file) {
  const app = openAppDatabase(file)
  try {
    const { roles, branches, entries, refs } = app.repos
    const role = roles.create({ name: '学习者' })
    const parent = branches.create({ roleId: role.id, name: PARENT, sort: 0 })
    const branch = branches.create({ roleId: role.id, parentId: parent.id, name: BRANCH, sort: 1 })
    const empty = branches.create({ roleId: role.id, name: EMPTY, sort: 2 })
    const changed = branches.create({ roleId: role.id, name: CHANGED, sort: 5 })
    branches.create({ roleId: role.id, parentId: branch.id, name: CHILD, sort: 3 })
    const makeEntry = (branchId, title) => entries.create({
      primaryBranchId: branchId, roleIds: [role.id], title,
      bodyMd: '## 按钮与状态\n\n常用操作用简短动词。只有当前操作可以使用强调色。'
    })
    const primary = makeEntry(branch.id, TITLE)
    const source = makeEntry(parent.id, '本周阅读')
    refs.add({ entryId: source.id, branchId: branch.id })
    const refOnly = branches.create({ roleId: role.id, name: REF_ONLY, sort: 4 })
    refs.add({ entryId: primary.id, branchId: refOnly.id })
    const discardedChild = branches.create({ roleId: role.id, parentId: empty.id, name: '已删子分支' })
    const discardedEntry = makeEntry(empty.id, '已删条目')
    const discardedRef = refs.add({ entryId: source.id, branchId: empty.id })
    branches.softDelete(discardedChild.id)
    entries.softDelete(discardedEntry.id)
    refs.softDelete(discardedRef.id)
    return { roleId: role.id, branchId: branch.id, emptyId: empty.id, changedId: changed.id }
  } finally {
    app.close()
  }
}

function snapshot(file) {
  const app = openAppDatabase(file)
  try {
    return ['branch', 'entry', 'ref'].map(table => app.db.prepare(
      `SELECT id, deleted_at, updated_at FROM ${table} ORDER BY id`
    ).all())
  } finally {
    app.close()
  }
}

async function click(cdp, expression) {
  await cdp.evaluate(`(${expression})?.click()`)
}

async function browse(cdp, name) {
  await click(cdp, row(name))
  return cdp.waitFor(`${crumb} === ${q(name)}`, 1200)
}

async function pointAt(cdp, expression) {
  const point = await cdp.evaluate(`(() => {
    const rect = (${expression}).getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })()`)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  return point
}

async function waitForDialogs(count) {
  const deadline = Date.now() + 2000
  while (dialogs.length < count && Date.now() < deadline) await sleep(25)
}

async function verifyMenus(cdp) {
  const rowMenus = await cdp.evaluate(`[...document.querySelectorAll(${q(rows)})].map(row => ({
    triggers: row.querySelectorAll('[data-test="branch-menu"][aria-haspopup="menu"]').length,
    inline: row.querySelectorAll('button:not(.name, .chev, [data-test="branch-menu"]), a[href], [role="button"], [role="menuitem"]').length
  }))`)
  const hasMenu = rowMenus.length >= 3 && rowMenus.every(({ triggers, inline }) => triggers === 1 && inline === 0)
  check('每行一个操作菜单且没有行内改名或删除', hasMenu, JSON.stringify(rowMenus))
  check('点击分支行切换当前浏览', await browse(cdp, BRANCH))
  await click(cdp, `${row(PARENT)}?.querySelector('.chev')`)
  check('点击展开入口只折叠子分支', await cdp.evaluate(`!(${row(BRANCH)}) && ${crumb} === ${q(BRANCH)}`))
  await click(cdp, `${row(PARENT)}?.querySelector('.chev')`)
  if (!hasMenu) return false

  await click(cdp, trigger(EMPTY))
  check('点击其他分支的菜单不会切换浏览分支', await cdp.evaluate(`${crumb} === ${q(BRANCH)}`))
  const contents = await cdp.evaluate(`(() => {
    const popup = ${select(menu)}
    if (!popup) return null
    const r = popup.getBoundingClientRect()
    return { portaled: popup.parentNode === document.body, onScreen: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      items: [...popup.querySelectorAll('[role="menuitem"]')].map(el => [el.textContent.trim(), el.classList.contains('btn-danger')]) }
  })()`)
  check('浮层在视口内，只有删除项使用危险样式', contents?.portaled && contents?.onScreen &&
    JSON.stringify(contents?.items) === JSON.stringify([['新建子分支', false], ['重命名', false], ['删除', true]]))
  await cdp.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))`)
  check('End 聚焦末项，Esc 关闭并还焦触发器',
    await cdp.evaluate(`document.activeElement === ${item('删除')}`) &&
    await cdp.evaluate(`(() => {
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      return true
    })()`) && await cdp.waitFor(`!${select(menu)} && document.activeElement === ${trigger(EMPTY)}`, 500))
  await cdp.evaluate(`${row(PARENT)}?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`)
  check('分支行右键打开同一菜单且不改变浏览', await cdp.evaluate(`Boolean(${select(menu)}) && ${crumb} === ${q(BRANCH)}`))
  await cdp.evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
  check('点击菜单外关闭', await cdp.evaluate(`!${select(menu)}`))
  await click(cdp, trigger(PARENT))
  await click(cdp, trigger(EMPTY))
  check('同一时间只显示一个操作菜单', await cdp.evaluate(`document.querySelectorAll('${menu}').length === 1 &&
    ${trigger(PARENT)}?.getAttribute('aria-expanded') === 'false' && ${trigger(EMPTY)}?.getAttribute('aria-expanded') === 'true'`))
  await click(cdp, select('[data-nav="search"]'))
  check('树卸载后菜单从浮层移除', await cdp.evaluate(`!${select(menu)}`))
  await click(cdp, select('[data-nav="memory"]'))
  await cdp.waitFor(`Boolean(${trigger(BRANCH)})`)
  return true
}

async function verifyMenuScroll(cdp) {
  const tree = select('.side .tree-body')
  const spacer = select('[data-test="menu-scroll-fixture"]')
  await cdp.evaluate(`(() => {
    const spacer = document.createElement('div')
    spacer.dataset.test = 'menu-scroll-fixture'
    spacer.style.height = '1100px'
    ${tree}.append(spacer)
  })()`)
  try {
    for (const offset of [180, 850]) {
      await click(cdp, trigger(REF_ONLY))
      const wasOpen = await cdp.evaluate(`Boolean(${select(menu)})`)
      await cdp.evaluate(`${tree}.scrollTop = ${offset}`)
      const geometry = await cdp.evaluate(`({
        actual: ${tree}.scrollTop,
        anchorBottom: ${trigger(REF_ONLY)}.getBoundingClientRect().bottom,
        treeTop: ${tree}.getBoundingClientRect().top
      })`)
      const closed = await cdp.waitFor(`!${select(menu)}`, 700)
      check(`分支按钮滚出树视口后关闭菜单（${offset}px）`,
        wasOpen && Math.abs(geometry.actual - offset) < 1 && geometry.anchorBottom < geometry.treeTop && closed,
        q({ wasOpen, ...geometry, closed }))
      if (!closed) await cdp.evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
      await cdp.evaluate(`${tree}.scrollTop = 0`)
    }
  } finally {
    await cdp.evaluate(`${spacer}?.remove()`)
  }
}

function requests(file, channel) {
  const trace = join(dirname(file), 'branch-ipc.log')
  if (!existsSync(trace)) return 0
  return readFileSync(trace, 'utf8').split('\n').filter(line => line === `data:branches:${channel}`).length
}

async function verifyImpact(cdp, file, ids, hasMenu) {
  check('浏览和打开菜单不提前查询删除影响', requests(file, 'impact') === 0)
  const before = snapshot(file)
  const counts = await cdp.evaluate(`typeof window.bridge.branchImpact === 'function'
    ? Promise.all([window.bridge.branchImpact(${q(ids.branchId)}), window.bridge.branchImpact(${q(ids.emptyId)})]) : null`)
  check('影响统计只读并忽略已软删除的数据',
    JSON.stringify(counts) === q([{ childBranches: 1, entries: 1, sideRefs: 1 }, { childBranches: 0, entries: 0, sideRefs: 0 }]) &&
    q(before) === q(snapshot(file)), JSON.stringify(counts))
  if (!hasMenu || !counts) return
  accept = true
  await click(cdp, trigger(BRANCH))
  await click(cdp, item('删除'))
  await cdp.waitFor(`Boolean(${select('.error')})`, 1000)
  const blocked = await cdp.evaluate(`${select('.error')}?.textContent.trim()`)
  check('非空分支提示影响且不调用删除 IPC',
    blocked === `“${BRANCH}”包含 1 个子分支、1 条条目、1 个旁支引用，当前不能直接删除。` &&
    dialogs.length === 0 && requests(file, 'impact') === 3 && requests(file, 'remove') === 0 &&
    q(before) === q(snapshot(file)), JSON.stringify({ blocked, removeCalls: requests(file, 'remove') }))
  await click(cdp, trigger(REF_ONLY))
  await click(cdp, item('删除'))
  check('仅有旁支引用也不能删除', await cdp.waitFor(`${select('.error')}?.textContent.includes('0 个子分支、0 条条目、1 个旁支引用')`, 800) &&
    dialogs.length === 0 && requests(file, 'remove') === 0)
  accept = false
  await click(cdp, trigger(EMPTY))
  await click(cdp, item('删除'))
  await waitForDialogs(1)
  check('空分支进入最终确认，取消后仍保留', dialogs.length === 1 && dialogs[0].type === 'confirm' &&
    dialogs[0].message.includes(EMPTY) && requests(file, 'remove') === 0 &&
    q(before) === q(snapshot(file)), q(dialogs.map(({ type, message }) => ({ type, message }))))
  accept = true
  await click(cdp, trigger(EMPTY))
  await click(cdp, item('删除'))
  check('确认后只软删除空分支', await cdp.waitFor(`!(${row(EMPTY)})`, 1200) &&
    dialogs.length === 2 && requests(file, 'remove') === 1 &&
    snapshot(file)[0].some(row => row.id === ids.emptyId && row.deleted_at !== null))

  const impactRequests = requests(file, 'impact')
  const removeRequests = requests(file, 'remove')
  beforeConfirm = ({ type, message }) => {
    if (type !== 'confirm' || !message.includes(CHANGED)) return
    const app = openAppDatabase(file)
    try {
      app.repos.entries.create({ primaryBranchId: ids.changedId, roleIds: [ids.roleId], title: '等待确认时新增', bodyMd: '' })
    } finally {
      app.close()
    }
  }
  await click(cdp, trigger(CHANGED))
  await click(cdp, item('删除'))
  await waitForDialogs(3)
  beforeConfirm = undefined
  const raced = await cdp.waitFor(`${select('.error')}?.textContent.trim() === ${q(`“${CHANGED}”包含 0 个子分支、1 条条目、0 个旁支引用，当前不能直接删除。`)}`, 900)
  check('确认期间分支变成非空时重新查询且不调用删除 IPC',
    raced && dialogs.length === 3 && requests(file, 'impact') === impactRequests + 2 &&
    requests(file, 'remove') === removeRequests && await cdp.evaluate(`Boolean(${row(CHANGED)})`),
    q({ raced, impactCalls: requests(file, 'impact') - impactRequests, removeCalls: requests(file, 'remove') - removeRequests }))
}

async function fill(cdp, expression, text) {
  await cdp.evaluate(`(() => {
    const input = ${expression}
    if (!input) return
    input.value = ${q(text)}
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await cdp.evaluate(`(() => {
    const input = ${expression}
    if (!input) return
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    if (input.form) input.form.requestSubmit()
  })()`)
}

async function verifyBranchActions(cdp, file, ids) {
  const newName = '文摘'
  const newChild = '待复读'
  await browse(cdp, BRANCH)
  await click(cdp, trigger(CHILD))
  await click(cdp, item('重命名'))
  const renameInput = select('.side .tree .rename')
  check('重命名聚焦行内输入且留在原浏览分支', await cdp.evaluate(`document.activeElement === ${renameInput} && ${crumb} === ${q(BRANCH)}`))
  await cdp.evaluate(`${renameInput}.value = '尚未提交'; ${renameInput}.dispatchEvent(new Event('input', { bubbles: true }))`)
  const point = await pointAt(cdp, renameInput)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'right', clickCount: 1, ...point })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'right', clickCount: 1, ...point })
  const renameState = await cdp.evaluate(`({
    popup: Boolean(${select(menu)}),
    focused: document.activeElement === ${renameInput},
    text: ${renameInput}?.value
  })`)
  const original = openAppDatabase(file)
  try {
    const storedNames = original.repos.branches.children(ids.branchId).map(branch => branch.name)
    check('在改名输入右键保持编辑、未提交且不打开分支菜单',
      !renameState.popup && renameState.focused && renameState.text === '尚未提交' &&
      storedNames.includes(CHILD) && !storedNames.includes('尚未提交'), q({ ...renameState, storedNames }))
  } finally {
    original.close()
  }
  if (!renameState.focused) return
  await fill(cdp, renameInput, newName)
  check('重命名更新分支行', await cdp.waitFor(`Boolean(${row(newName)})`, 800))
  await click(cdp, trigger(newName))
  await click(cdp, item('新建子分支'))
  const newInput = select('.side .tree .new-row input')
  check('新建入口保留浏览分支并打开输入', await cdp.evaluate(`document.activeElement === ${newInput} && ${crumb} === ${q(BRANCH)}`))
  await fill(cdp, newInput, newChild)
  const appeared = await cdp.waitFor(`${crumb} === ${q(newChild)}`, 800)
  const app = openAppDatabase(file)
  try {
    const parent = app.repos.branches.children(ids.branchId).find(branch => branch.name === newName)
    const child = parent && app.repos.branches.children(parent.id).some(branch => branch.name === newChild)
    check('新建子分支挂在菜单对应行', appeared && child, q({ appeared, parent: parent?.name, child }))
  } finally {
    app.close()
  }
  check('空状态保留写第一条和从别处导入', await cdp.evaluate(`(() => {
    const area = ${select('.empty-branch')}
    return area?.querySelector('.btn-primary')?.textContent.trim() === '写第一条' &&
      area?.querySelector('.btn-secondary')?.textContent.trim() === '从别处导入' &&
      !${select('.action-row .btn-primary')}
  })()`))
}

async function main() {
  mkdirSync(TMP, { recursive: true })
  await verifyControlsCleanup(TMP, check)
  const data = mkdtempSync(join(TMP, 'verify-s16-controls-'))
  const file = join(data, 'second-brain.db')
  let child
  let cdp
  await withControlsCleanup(async () => {
    const ids = seed(file)
    const env = { ...process.env, SECOND_BRAIN_USER_DATA: data, SECOND_BRAIN_DISABLE_GPU: '1' }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_OPTIONS
    child = spawn(require('electron'), [
      join(ROOT, 'scripts/fixtures/s16-controls-main.cjs'),
      `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`
    ], { cwd: ROOT, env, stdio: 'ignore' })
    cdp = await connectToElectron(PORT, {
      acceptDialog: (dialog) => {
        beforeConfirm?.(dialog)
        dialogs.push(dialog)
        return accept
      }
    })
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false })
    if (!await cdp.waitFor(`Boolean(${row(BRANCH)})`)) throw new Error('演示分支没有载入')
    const hasMenu = await verifyMenus(cdp)
    if (hasMenu) await verifyMenuScroll(cdp)
    await verifyImpact(cdp, file, ids, hasMenu)
    if (hasMenu) await verifyBranchActions(cdp, file, ids)
    await verifyEditorControls(cdp, { click, pointAt, check, browseEntryBranch: () => browse(cdp, BRANCH), title: TITLE })
    check('渲染进程无异常或 console.error', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' / '))
    if (!failed && process.argv.includes('--screenshot')) {
      await click(cdp, trigger(PARENT))
      const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: false })
      const png = Buffer.from(screenshot.result.data, 'base64')
      if (png.length > 100 * 1024) throw new Error(`截图超限（${png.length} 字节）`)
      writeFileSync(join(ROOT, 'docs/assets/s16-controls.png'), png)
      console.log(`实拍 docs/assets/s16-controls.png（${png.length} 字节）`)
    }
  }, [() => cdp?.close(), () => stopElectron(child), () => removeWorkspace(TMP, data)])
}

await main()
console.log(`S16 控件验收：${passed}/${passed + failed} 项通过`)
if (failed) process.exitCode = 1
