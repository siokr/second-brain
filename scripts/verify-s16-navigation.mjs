import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectToElectron, sleep, stopElectron } from './electron-ui-cdp.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const ELECTRON = require('electron')
const PORT = 9488
const TMP = join(ROOT, 'tmp')
const NAV_LABELS = ['记忆', '搜索', '关系视图', '保险库', '导出']
const NAV_TOGGLE = '[data-test="nav-toggle"]'
const TREE = '.side .tree-part'
const LIST = '.side .list-part'
const SPLITTER = '[data-test="mem-split"]'
const DEEP_ROLE = '深层路径验收'
const DEEP_BRANCH = '需要显示的分支'

let passed = 0
let failed = 0
function check(label, ok, detail = '') {
  if (ok) passed += 1
  else failed += 1
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`)
}

function seed(userData) {
  const { openAppDatabase } = require(join(ROOT, 'out/verify/main/db/index.js'))
  const database = openAppDatabase(join(userData, 'second-brain.db'))
  try {
    const { roles, branches, entries } = database.repos
    const role = roles.create({ name: 'gamer' })
    // 启动按整个角色的 sort 取第一条，演示数据明确指定默认分支。
    const game = branches.create({ roleId: role.id, name: '游戏', sort: 0 })
    const genshin = branches.create({ roleId: role.id, parentId: game.id, name: '原神', sort: 1 })
    const gacha = branches.create({ roleId: role.id, parentId: genshin.id, name: '抽卡', sort: 2 })
    const play = branches.create({ roleId: role.id, parentId: genshin.id, name: '游玩记录', sort: 3 })
    branches.create({ roleId: role.id, name: '游戏攻略', sort: 4 })
    entries.create({ primaryBranchId: game.id, title: '游戏总览', bodyMd: '这里汇总我最近在玩的游戏。', roleIds: [role.id] })
    entries.create({ primaryBranchId: gacha.id, title: '胡桃池抽卡记录', bodyMd: '## 3 月 14 日\n\n80 抽，歪了一次七七。\n\n下次留够大保底再抽。', roleIds: [role.id] })
    entries.create({ primaryBranchId: gacha.id, title: '小保底垫到 60 抽', bodyMd: '结论：以后只垫 60。', roleIds: [role.id] })
    entries.create({ primaryBranchId: play.id, title: '海灯节游玩记录', bodyMd: '在璃月看了烟花。', roleIds: [role.id] })
    const deepRole = roles.create({ name: DEEP_ROLE })
    let parentId = null
    for (let level = 1; level <= 20; level += 1) {
      const name = level === 20 ? DEEP_BRANCH : `第 ${level} 层归档分支`
      parentId = branches.create({ roleId: deepRole.id, parentId, name, sort: level }).id
    }
    entries.create({ primaryBranchId: parentId, title: '演示条目', bodyMd: '', roleIds: [deepRole.id] })
    return { roleId: deepRole.id, branchId: parentId }
  } finally {
    database.close()
  }
}

const q = JSON.stringify
const select = (selector) => `document.querySelector(${q(selector)})`
const click = (cdp, selector) => cdp.evaluate(`${select(selector)}?.click()`)

function chooseBranch(cdp, name) {
  return cdp.evaluate(`[...document.querySelectorAll(${q(TREE + ' .row')})]
    .find(row => row.querySelector('.name')?.textContent.trim() === ${q(name)})?.click()`)
}

async function reload(cdp) {
  const previous = await cdp.evaluate('performance.timeOrigin')
  await cdp.send('Page.reload')
  if (!await cdp.waitFor(`performance.timeOrigin !== ${previous} && document.querySelector('.side .card')`)) {
    throw new Error('刷新后记忆列表没有重新就绪')
  }
}

async function navLayout(cdp) {
  return cdp.evaluate(`(() => {
    const rail = document.querySelector('nav.rail')
    const buttons = [...rail.querySelectorAll('[data-nav]')]
    const first = buttons[0].getBoundingClientRect()
    const second = buttons[1].getBoundingClientRect()
    const third = buttons[2].getBoundingClientRect()
    return {
      keys: buttons.filter(el => el.getBoundingClientRect().width > 0 && !el.disabled).map(el => el.dataset.nav),
      labels: buttons.map(el => el.innerText.trim()).filter(Boolean),
      expanded: rail.querySelector(${q(NAV_TOGGLE)})?.getAttribute('aria-expanded') ?? null,
      width: rail.getBoundingClientRect().width,
      row: first.height,
      gap: third.top - second.bottom,
      icon: buttons[0].querySelector('svg').getBoundingClientRect().width,
      editor: document.querySelector('.editor')?.getBoundingClientRect().width,
      sidebar: document.querySelector('.side')?.getBoundingClientRect().width
    }
  })()`)
}

async function setIcon(cdp, value) {
  await click(cdp, '.rail [title="设置"]')
  const iconInput = 'document.querySelectorAll(".num-combo .num")[1]'
  if (!await cdp.waitFor(iconInput)) throw new Error('没有找到设置里的图标大小输入框')
  await cdp.evaluate(`(() => {
    const input = ${iconInput}
    input.value = ${q(String(value))}
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('blur', { bubbles: true }))
  })()`)
  await click(cdp, '.sheet .x')
}

async function verifyNavigation(cdp) {
  const expanded = await navLayout(cdp)
  const hasToggle = expanded.expanded !== null
  check('主导航有带展开状态的开关', hasToggle)
  check('默认展开并显示五个功能名称', expanded.expanded === 'true' && q(expanded.labels) === q(NAV_LABELS), q(expanded.labels))

  await setIcon(cdp, 22)
  const biggerExpanded = await navLayout(cdp)
  check('展开时放大图标同步增大栏宽、行高和行距', biggerExpanded.icon === 22 && biggerExpanded.width > expanded.width && biggerExpanded.row > expanded.row && biggerExpanded.gap > expanded.gap, q({ expanded, biggerExpanded }))

  if (!hasToggle) return
  await click(cdp, NAV_TOGGLE)
  const biggerCollapsed = await navLayout(cdp)
  check('收起仅隐去文字，五个功能仍可点击', biggerCollapsed.expanded === 'false' && biggerCollapsed.labels.length === 0 && q(biggerCollapsed.keys) === q(expanded.keys) && biggerCollapsed.keys.length === 5, q(biggerCollapsed))
  check('收起为编辑区腾出宽度', biggerCollapsed.width < biggerExpanded.width && biggerCollapsed.editor > biggerExpanded.editor && biggerCollapsed.sidebar === biggerExpanded.sidebar, `编辑区 ${biggerExpanded.editor} → ${biggerCollapsed.editor}，侧栏 ${biggerCollapsed.sidebar}`)
  await click(cdp, '[data-nav="search"]')
  check('收起后功能导航仍可切换页面', await cdp.waitFor(`${select('[data-nav="search"]')}?.getAttribute('aria-current') === 'page'`))
  await click(cdp, '[data-nav="memory"]')

  await setIcon(cdp, 17)
  const collapsed = await navLayout(cdp)
  check('收起时图标缩小同步缩小栏宽、行高和行距', collapsed.icon === 17 && collapsed.width < biggerCollapsed.width && collapsed.row < biggerCollapsed.row && collapsed.gap < biggerCollapsed.gap, q({ biggerCollapsed, collapsed }))
  await reload(cdp)
  const reloadedCollapsed = await navLayout(cdp)
  check('刷新后记住收起状态', reloadedCollapsed.expanded === 'false' && reloadedCollapsed.labels.length === 0)
  await click(cdp, NAV_TOGGLE)
  await reload(cdp)
  const reloadedExpanded = await navLayout(cdp)
  check('再次展开并刷新后显示全部功能名称', reloadedExpanded.expanded === 'true' && q(reloadedExpanded.labels) === q(NAV_LABELS))
}

async function sidebarLayout(cdp) {
  return cdp.evaluate(`(() => {
    const height = selector => document.querySelector(selector)?.getBoundingClientRect().height ?? 0
    return {
      tree: height(${q(TREE)}),
      list: height(${q(LIST)}),
      title: document.querySelector('.side .tree-head > span')?.textContent.trim(),
      branch: document.querySelector('.side .crumbs .cur')?.textContent.trim(),
      count: document.querySelector('.side .crumbs .count')?.textContent.trim(),
      sortInHeader: Boolean(document.querySelector('.side .crumbs .sort-btn')),
      repeatedPath: Boolean(document.querySelector(${q(TREE + ' .crumbs')}))
    }
  })()`)
}

function splitterPoint(cdp) {
  return cdp.evaluate(`(() => {
    const rect = ${select(SPLITTER)}.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })()`)
}

async function pressSplitter(cdp, start) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 })
}

async function dragSplitter(cdp, distance) {
  const start = await splitterPoint(cdp)
  await pressSplitter(cdp, start)
  const end = { x: start.x, y: start.y + distance }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'left', buttons: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', clickCount: 1 })
}

async function verifySplitCancellation(cdp) {
  for (const event of ['pointercancel', 'lostpointercapture']) {
    const point = await splitterPoint(cdp)
    const before = await sidebarLayout(cdp)
    await cdp.evaluate(`${select(SPLITTER)}.addEventListener('pointerdown', event => {
      window.testSplitPointer = event.pointerId
    }, { once: true })`)
    await pressSplitter(cdp, point)
    try {
      // Chromium applies pending pointer capture on the next input event.
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'left', buttons: 1 })
      const outcome = await cdp.evaluate(`(() => {
        const split = ${select(SPLITTER)}
        const pointerId = window.testSplitPointer
        delete window.testSplitPointer
        if (!split.hasPointerCapture(pointerId)) return { captured: false }
        if (${q(event)} === 'lostpointercapture') {
          split.releasePointerCapture(pointerId)
        } else {
          split.dispatchEvent(new PointerEvent('pointercancel', { pointerId, bubbles: true }))
          // A later mouse event can also end native capture, so check cancellation now.
          return { captured: true, canceled: !document.body.classList.contains('dragging-split') }
        }
        return { captured: true }
      })()`)
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y + 45, buttons: 0 })
      const stillDragging = await cdp.evaluate("document.body.classList.contains('dragging-split')")
      const after = await sidebarLayout(cdp)
      check(`分隔条 ${event} 后无按键移动不会改高度`, outcome.captured && outcome.canceled !== false && !stillDragging && before.tree === after.tree, q({ ...outcome, stillDragging, before: before.tree, after: after.tree }))
    } finally {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 })
    }
  }
}

async function verifySidebar(cdp) {
  const layout = await sidebarLayout(cdp)
  check('记忆侧栏启动即显示分支树和条目列表', layout.tree > 0 && layout.list > 0, q(layout))
  check('树显示分支标题，列表头显示当前分支、条数和排序', layout.title === '分支' && layout.branch === '游戏' && layout.count === '1 条' && layout.sortInHeader && !layout.repeatedPath, q(layout))
  if (!layout.tree) return
  await chooseBranch(cdp, '抽卡')
  const branchSelected = await cdp.waitFor(`document.querySelector('.side .crumbs .cur')?.textContent.trim() === '抽卡' && document.querySelector('.side .crumbs .count')?.textContent.trim() === '2 条'`)
  const selected = await sidebarLayout(cdp)
  check('选择分支更新列表，同时分支树保持可见', branchSelected && selected.tree > 0 && selected.list > 0, q(selected))
  if (!selected.tree) return

  await dragSplitter(cdp, 64)
  const moved = await sidebarLayout(cdp)
  check('拖动分隔条调整两块区域的高度', moved.tree === selected.tree + 64 && moved.list === selected.list - 64, q({ selected, moved }))
  await reload(cdp)
  const remembered = await sidebarLayout(cdp)
  check('刷新后恢复拖动后的分支区域高度', remembered.tree === moved.tree && remembered.list > 0, q(remembered))
  if (!remembered.tree) return

  await dragSplitter(cdp, 400)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 640, deviceScaleFactor: 1, mobile: false })
  const shortWindow = await sidebarLayout(cdp)
  check('窄窗口保留足够空间显示条目列表', shortWindow.tree > 0 && shortWindow.list >= 160, q(shortWindow))
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false })
  await dragSplitter(cdp, selected.tree - (await sidebarLayout(cdp)).tree)
}

async function chooseRole(cdp, name) {
  await click(cdp, '[data-test="role-avatar"]')
  await cdp.evaluate(`[...document.querySelectorAll('.palette .item')]
    .find(row => row.querySelector('.nm')?.textContent.trim() === ${q(name)})?.click()`)
  if (!await cdp.waitFor(`document.querySelector('.topmeta .mono')?.textContent.includes(${q(name)})`)) {
    throw new Error(`未切换到演示角色 ${name}`)
  }
}

async function verifyDeepBranch(cdp, data, deepBranch) {
  await chooseRole(cdp, DEEP_ROLE)
  if (!await cdp.waitFor(`document.querySelectorAll('.side .tree .row .name').length === 20`)) {
    throw new Error('没有加载 20 层分支')
  }
  await chooseBranch(cdp, DEEP_BRANCH)
  if (!await cdp.waitFor(`document.querySelector('.side .card .ct')?.textContent.trim() === '演示条目'`)) {
    throw new Error('深层分支没有加载演示条目')
  }
  const heading = `(() => {
    const el = document.querySelector('.side .crumbs')
    const { left, right } = el.getBoundingClientRect()
    const parts = ['.cur', '.count', '.sort-btn'].map(selector => {
      const part = el.querySelector(selector)
      const rect = part.getBoundingClientRect()
      return { text: part.textContent.trim(), width: rect.width, visible: rect.width > 0 && rect.left >= left && rect.right <= right }
    })
    return { width: el.clientWidth, scroll: el.scrollWidth, parts }
  })()`
  for (const width of [320, 240]) {
    await cdp.evaluate(`document.querySelector('.side').style.width = '${width}px'`)
    const layout = await cdp.evaluate(heading)
    const [name, count, sort] = layout.parts
    check(`20 层路径在侧栏 ${width}px 可见分支名、条数和排序`, layout.scroll <= layout.width && layout.parts.every(part => part.visible) && name.width >= 60 && name.text === DEEP_BRANCH && count.text === '1 条' && sort.text.length > 0, q(layout))
  }
  await cdp.evaluate("document.querySelector('.side').style.width = '320px'")
  await verifyRepeatedBranchClick(cdp, data, deepBranch)
  await chooseRole(cdp, 'gamer')
  if (!await cdp.waitFor(`document.querySelector('.side .card .ct')?.textContent.trim() === '游戏总览'`)) {
    throw new Error('未返回演示角色的默认分支')
  }
}

async function verifyRepeatedBranchClick(cdp, data, { branchId, roleId }) {
  const { openAppDatabase } = require(join(ROOT, 'out/verify/main/db/index.js'))
  const database = openAppDatabase(join(data, 'second-brain.db'))
  try {
    const { entries, weights } = database.repos
    const visits = () => weights.get('branch', branchId)?.visitCount ?? 0
    if (visits() !== 1) throw new Error(`首次选择深层分支后访问计数应为 1，实际为 ${visits()}`)
    entries.create({ primaryBranchId: branchId, title: '在侧栏加载后写入的条目', bodyMd: '', roleIds: [roleId] })
    await chooseBranch(cdp, DEEP_BRANCH)
    const reloaded = await cdp.waitFor(`document.querySelectorAll('.side .card').length === 2`, 550)
    await sleep(100)
    check('重复点击已选分支不会重查列表或增加访问次数', !reloaded && visits() === 1, q({ reloaded, visits: visits() }))

    await chooseBranch(cdp, '第 19 层归档分支')
    if (!await cdp.waitFor(`document.querySelector('.side .crumbs .cur')?.textContent.trim() === '第 19 层归档分支'`)) {
      throw new Error('未切换到另一个分支')
    }
    await chooseBranch(cdp, DEEP_BRANCH)
    check('切换分支后再返回会加载已落库的条目', await cdp.waitFor(`document.querySelectorAll('.side .card').length === 2`))
  } finally {
    database.close()
  }
}

async function captureScreenshots(cdp) {
  await chooseBranch(cdp, '抽卡')
  const selected = await cdp.waitFor(`${select('.side .card .ct')}?.textContent.trim() === '小保底垫到 60 抽' ||
    ${select('.side .card .ct')}?.textContent.trim() === '胡桃池抽卡记录'`)
  if (!selected) throw new Error('截图前没有加载抽卡记录')
  await cdp.evaluate(`[...document.querySelectorAll('.side .card')]
    .find(card => card.querySelector('.ct')?.textContent.trim() === '胡桃池抽卡记录')?.click()`)
  if (!await cdp.waitFor(`${select('.title-input')}?.value === '胡桃池抽卡记录'`)) {
    throw new Error('截图前没有打开示例条目')
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 800 })
  await cdp.evaluate('document.fonts.ready.then(() => true)')

  for (const state of ['expanded', 'collapsed']) {
    if (state === 'collapsed') await click(cdp, NAV_TOGGLE)
    const { result } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: false })
    const data = Buffer.from(result.data, 'base64')
    const width = data.readUInt32BE(16)
    if (width !== 1280 || data.length > 100 * 1024) throw new Error(`截图尺寸不合要求：${width}px / ${data.length} 字节`)
    const name = `s16-navigation-${state}.png`
    writeFileSync(join(ROOT, 'docs/assets', name), data)
    console.log(`截图 ${name}：${width}px / ${data.length} 字节`)
  }
}

async function main() {
  mkdirSync(TMP, { recursive: true })
  const data = mkdtempSync(join(TMP, 'verify-s16-navigation-'))
  let child
  let cdp
  try {
    const deepBranch = seed(data)
    const env = { ...process.env, SECOND_BRAIN_USER_DATA: data, SECOND_BRAIN_DISABLE_GPU: '1' }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_OPTIONS
    child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: 'ignore' })
    child.on('error', (error) => { console.error(error); process.exitCode = 1 })
    cdp = await connectToElectron(PORT)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false })
    if (!await cdp.waitFor(`${select('.side .card')}`)) throw new Error('记忆列表没有加载演示条目')
    await verifyNavigation(cdp)
    await verifySidebar(cdp)
    await verifySplitCancellation(cdp)
    await verifyDeepBranch(cdp, data, deepBranch)
    check('整轮操作控制台零报错', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' ｜ '))
    if (failed === 0 && process.argv.includes('--screenshot')) await captureScreenshots(cdp)
  } finally {
    cdp?.close()
    await stopElectron(child)
    if (dirname(data) !== TMP) throw new Error(`意外的临时目录：${data}`)
    rmSync(data, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  }
}

await main()
console.log(`S16 导航验收：${passed}/${passed + failed} 项通过`)
if (failed) process.exitCode = 1
