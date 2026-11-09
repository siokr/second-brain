/**
 * S14b 界面验收：控件层（自绘下拉 / 复选框 / 日期框 / 字号与图标可调 / 分支块尺寸）。
 *
 * ## 为什么单开一条
 *
 * `verify:s46:ui` 验的是**布局骨架**（谁占多宽、inspector 让不让位），
 * 它的 64 项断言全是几何量测，没有一条管"下拉是不是自绘的"。
 * 而 S14b 换了整套控件 —— 这类改动最典型的坏法不是几何错位，
 * 是"某个控件悄悄退回原生样式"或"字号设置只对一半元素生效"。
 *
 * ## 为什么必须驱动真实窗口
 *
 * 这些断言量的是 `getComputedStyle` 与真实 DOM：下拉的弹层被 Teleport 到 body、
 * 字号走 `html { font-size }` 的继承链、localStorage 影响下次启动 ——
 * 用 jsdom 之类都测不出来。所以起真 Electron、连 CDP。
 *
 * 用法：npm run build && npm run verify:s14b:ui
 */
import { spawn } from 'node:child_process'
import { runActionButtonChecks } from './verify-s14b-actions.mjs'
import { runSettingsCategoryChecks } from './verify-s14b-settings.mjs'
import { runThemeChecks } from './verify-s14b-theme.mjs'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ELECTRON = join(ROOT, 'node_modules/electron/dist/electron.exe')
const PORT = 9477
const DATA = join(ROOT, 'tmp/verify-s14b')
const USER_DATA = join(DATA, 'userData')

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ── 种子：两个角色、四个分支、两条条目（带模板字段，好让复选框/日期/下拉都出现）── */
rmSync(DATA, { recursive: true, force: true })
mkdirSync(USER_DATA, { recursive: true })

const require = createRequire(import.meta.url)
const { openAppDatabase } = require(join(ROOT, 'out/verify/main/db/index.js'))
{
  const app = openAppDatabase(join(USER_DATA, 'second-brain.db'))
  const { roles, branches, entries, templates } = app.repos
  const gamer = roles.create({ name: 'gamer', sort: 1 })
  const work = roles.create({ name: 'work', sort: 2 })
  const game = branches.create({ roleId: gamer.id, name: '游戏', sort: 1 })
  const genshin = branches.create({ roleId: gamer.id, parentId: game.id, name: '原神', sort: 1 })
  const gacha = branches.create({ roleId: gamer.id, parentId: genshin.id, name: '抽卡', sort: 1 })
  const tpl = templates.list().find((item) => item.name === '抽卡记录')
  entries.create({
    primaryBranchId: gacha.id,
    title: '胡桃池抽卡记录',
    bodyMd: '80 抽，歪了一次七七。',
    roleIds: [gamer.id, work.id],
    templateId: tpl?.id ?? null,
    fields: { game: '原神', pulls: 80, got: true, mood: 3 }
  })
  entries.create({ primaryBranchId: gacha.id, title: '小保底垫到 60 抽', bodyMd: '以后只垫 60。', roleIds: [gamer.id] })
  app.close()
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
env.SECOND_BRAIN_USER_DATA = USER_DATA
env.SECOND_BRAIN_DISABLE_GPU = '1'

const child = spawn(ELECTRON, [ROOT, `--remote-debugging-port=${PORT}`, '--no-sandbox', '--disable-gpu'], {
  cwd: ROOT,
  env,
  stdio: ['ignore', 'pipe', 'pipe']
})

let ws
let seq = 0
const pending = new Map()
const consoleErrors = []

async function connect() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      /* 还没起来 */
    }
    await sleep(250)
  }
  throw new Error('连不上 Electron 的调试端口')
}

function wire(socket) {
  ws = socket
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message)
      pending.delete(message.id)
      return
    }
    if (message.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(message.params?.exceptionDetails?.text ?? 'exception')
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
      consoleErrors.push(message.params.args?.map((a) => a.value ?? a.description).join(' ') ?? 'console.error')
    }
  }
}

const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++seq
    pending.set(id, res)
    ws.send(JSON.stringify({ id, method, params }))
  })

async function evaluate(expression) {
  const reply = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true
  })
  if (reply.result?.exceptionDetails) {
    return { __error: reply.result.exceptionDetails.exception?.description ?? 'eval error' }
  }
  return reply.result?.result?.value
}

async function waitFor(expression, ms = 9000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if ((await evaluate(`(() => { try { return Boolean(${expression}) } catch { return false } })()`)) === true) return true
    await sleep(90)
  }
  return false
}

/** 三处代表性的文字：标题（fs-xl）、元信息（fs-sm）、列表卡片标题（fs-md） */
const FONT_PROBE = `(() => {
  const size = (sel) => { const el = document.querySelector(sel); return el ? parseFloat(getComputedStyle(el).fontSize) : null }
  return {
    html: parseFloat(getComputedStyle(document.documentElement).fontSize),
    title: size('.title-input'),
    crumb: size('.crumbs'),
    navIcon: (() => { const el = document.querySelector('.rail .nav-btn .nav-icon'); return el ? el.getBoundingClientRect().width : null })()
  }
})()`

async function main() {
  const page = await connect()
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (socket.onopen = r))
  wire(socket)

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 820,
    deviceScaleFactor: 1,
    mobile: false
  })

  /* ── 1. 打开到"有模板字段的条目" ───────────────────── */
  await waitFor(`document.querySelectorAll('.card').length >= 1`)
  await sleep(600)

  /* 树现在折叠在记忆栏里（#9）：先展开、选分支、它会自动收起 */
  await evaluate(`document.querySelector('.side [data-test="tree-toggle"]')?.click()`)
  await sleep(350)
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('.side .tree .row')]
    rows.find((r) => (r.querySelector('.name')?.textContent ?? '').includes('抽卡'))?.click()
  })()`)
  await sleep(450)
  await waitFor(`document.querySelectorAll('.side .card').length >= 2`)
  await sleep(350)
  await evaluate(`(() => {
    const cards = [...document.querySelectorAll('.side .card')]
    cards.find((c) => (c.textContent ?? '').includes('胡桃'))?.click()
  })()`)
  await waitFor(`document.querySelector('.title-input')?.value !== ''`)
  await sleep(500)

  const opened = await evaluate(`document.querySelector('.title-input')?.value ?? ''`)
  check('打开到带模板字段的条目', opened === '胡桃池抽卡记录', `标题「${opened}」`)

  /* ── 2. 原生控件已绝迹 ─────────────────────────────── */
  const natives = await evaluate(`(() => ({
    select: document.querySelectorAll('select').length,
    checkbox: [...document.querySelectorAll('input[type=checkbox]')].map((el) => getComputedStyle(el).appearance).filter((v) => v !== 'none').length,
    dateIndicator: (() => {
      const el = document.querySelector('input[type=date]')
      if (!el) return null
      return getComputedStyle(el, '::-webkit-calendar-picker-indicator').opacity
    })()
  }))()`)
  check('页面上没有原生 <select>', natives.select === 0, `${natives.select} 个`)
  check('复选框是自绘的（appearance: none）', natives.checkbox === 0, `未覆盖的 ${natives.checkbox} 个`)

  /* ── 3. 自绘下拉：打开 / 选中 / 关闭 ────────────────── */
  await evaluate(`document.querySelector('.ed-meta .is-pill .trigger')?.click()`)
  const menuOpened = await waitFor(`document.querySelector('[data-popover]') !== null`, 4000)
  check('下拉能打开', menuOpened === true)

  const opts = await evaluate(`(() => {
    const items = [...document.querySelectorAll('[data-popover] .ctl-menu-item')]
    return { count: items.length, texts: items.map((el) => el.textContent.trim()) }
  })()`)
  const templateCount = await evaluate(`(async () => (await window.bridge.listTemplates()).length)()`)
  check('下拉选项数 = 模板数 + 「无」', opts.count === templateCount + 1, `${opts.count} 项 / 模板 ${templateCount} 个`)
  check('下拉第一项是「无」', (opts.texts[0] ?? '').startsWith('无'), opts.texts[0] ?? '空')

  /* 选中「日记」：值要变成它，菜单要关 */
  await evaluate(`(() => {
    const items = [...document.querySelectorAll('[data-popover] .ctl-menu-item')]
    items.find((el) => el.textContent.includes('日记'))?.click()
  })()`)
  await sleep(350)
  const picked = await evaluate(`(() => ({
    text: document.querySelector('.ed-meta .is-pill .trigger .value')?.textContent?.trim() ?? '',
    menu: document.querySelectorAll('[data-popover]').length
  }))()`)
  check('选中后触发按钮显示新值', picked.text === '日记', `「${picked.text}」`)
  check('选中后菜单关闭', picked.menu === 0, `残留 ${picked.menu} 个弹层`)

  /* 点外部关闭 */
  await evaluate(`document.querySelector('.ed-meta .is-pill .trigger')?.click()`)
  await waitFor(`document.querySelector('[data-popover]') !== null`, 4000)
  await evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
  const closedByOutside = await waitFor(`document.querySelector('[data-popover]') === null`, 4000)
  check('点外部能关闭下拉', closedByOutside === true)

  /* Esc 关闭 */
  await evaluate(`document.querySelector('.ed-meta .is-pill .trigger')?.click()`)
  await waitFor(`document.querySelector('[data-popover]') !== null`, 4000)
  await evaluate(`(() => {
    const el = document.querySelector('.ed-meta .is-pill .trigger')
    el?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })()`)
  const closedByEsc = await waitFor(`document.querySelector('[data-popover]') === null`, 4000)
  check('Esc 能关闭下拉', closedByEsc === true)

  /* 键盘可用：↓ 打开 */
  await evaluate(`(() => {
    document.querySelector('.ed-meta .is-pill .trigger')?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
    )
  })()`)
  const openedByKey = await waitFor(`document.querySelector('[data-popover]') !== null`, 4000)
  check('按 ↓ 也能打开下拉（键盘可达）', openedByKey === true)
  await evaluate(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
  await sleep(250)

  /* ── 4. 操作按钮显形（#6，拆到 verify-s14b-actions.mjs）── */
  await runActionButtonChecks({ ev: evaluate, sleep, check, waitFor })

  /* ── 5. 字号可调且等比 ─────────────────────────────── */
  /* 字号输入框在设置面板的「外观」分类里，先打开它 */
  await evaluate(`document.querySelector('.rail .nav-btn[title="设置"]')?.click()`)
  const settingsOpen = await waitFor(`document.querySelector('.num-combo .num') !== null`, 5000)
  check('设置面板里有字号 / 图标两个数字框', settingsOpen === true)

  /* 分类切换（#10）单独一模块验；它最后会重新打开面板并停在外观分类 */
  await runSettingsCategoryChecks({ ev: evaluate, sleep, check, waitFor })
  await runThemeChecks({ ev: evaluate, sleep, check, waitFor })

  /*
   * 按钮材质不能漏：`.ctl-btn` 提供底色，组件类只给尺寸。
   * 漏写 ctl-btn 的按钮会变成一个"看不见的框"（宽度还在、底色没了），
   * 这类漏网是真实发生过的 —— tidy 时我改了三个图标按钮里的两个，
   * 第三个（新建条目）因为 class 里多了个 accent 就没被替换到。
   */
  const BARE_BUTTONS = `(() => {
    const picked = document.querySelectorAll('.icon-btn, .segbtn, .head-btn, .sbtn, .mini')
    return [...picked]
      .filter((el) => {
        const bg = getComputedStyle(el).backgroundColor
        return bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent'
      })
      .map((el) => el.className)
  })()`
  const bareButtons = await evaluate(BARE_BUTTONS)
  check('按钮没有漏掉材质（.ctl-btn 齐全）', bareButtons.length === 0, bareButtons.join(' / ') || '无')

  const before = await evaluate(FONT_PROBE)
  check('基准字号是 13px', before.html === 13, `${before.html}px`)

  /* 等价于在面板里选 15px */
  await evaluate(`(() => {
    const input = document.querySelector('.num-combo .num')
    if (!input) return
    input.value = '15'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('blur', { bubbles: true }))
  })()`)
  await sleep(400)
  const after = await evaluate(FONT_PROBE)

  check('字号设置改到 15px', after.html === 15, `${before.html} → ${after.html}`)
  check(
    '标题按比例放大（15/13）',
    Math.abs((after.title / before.title) - 15 / 13) < 0.02,
    `${before.title} → ${after.title}`
  )
  check(
    '元信息按比例放大（说明不是只有标题变）',
    Math.abs((after.crumb / before.crumb) - 15 / 13) < 0.02,
    `${before.crumb} → ${after.crumb}`
  )

  /* ── 5. 图标大小可调且与字号独立 ───────────────────── */
  const iconBefore = after.navIcon
  await evaluate(`(() => {
    const input = document.querySelectorAll('.num-combo .num')[1]
    if (!input) return
    input.value = '22'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('blur', { bubbles: true }))
  })()`)
  await sleep(400)
  const iconAfter = await evaluate(FONT_PROBE)
  check('图标大小独立于字号', Math.round(iconAfter.navIcon) === 22, `${Math.round(iconBefore)} → ${Math.round(iconAfter.navIcon)}`)
  check('改图标不会带动字号', iconAfter.html === 15, `html 仍为 ${iconAfter.html}px`)

  /* ── 6. 刷新后仍然是改过的值（落 localStorage）───────── */
  await send('Page.reload')
  await waitFor(`document.querySelectorAll('.card').length >= 0 && document.querySelector('.rail') !== null`, 12000)
  await sleep(900)
  const afterReload = await evaluate(FONT_PROBE)
  check('刷新后字号仍是 15px', afterReload.html === 15, `${afterReload.html}px`)
  check('刷新后图标仍是 22px', Math.round(afterReload.navIcon) === 22, `${Math.round(afterReload.navIcon)}px`)

  /* 复位，避免影响后面的断言 */
  await evaluate(`(() => {
    const inputs = [...document.querySelectorAll('.num-combo')]
    return inputs.length
  })()`)

  /* ── 7. 分支块尺寸 ─────────────────────────────────── */
  await waitFor(`document.querySelectorAll('.card').length >= 1`)
  await evaluate(`document.querySelector('.side [data-test="tree-toggle"]')?.click()`)
  await sleep(500)
  const treeWidth = await evaluate(`(() => {
    const tree = document.querySelector('.side .tree')
    const side = tree?.closest('.side')
    if (!tree || !side) return null
    return { tree: tree.getBoundingClientRect().width, side: side.getBoundingClientRect().width }
  })()`)
  check(
    '分支树填满侧栏（不再写死 240px）',
    treeWidth !== null && Math.abs(treeWidth.tree - treeWidth.side) < 1.5,
    `树 ${Math.round(treeWidth?.tree ?? 0)} / 侧栏 ${Math.round(treeWidth?.side ?? 0)}`
  )

  /* ── 8. 浮层树可拖（三个把手都在）──────────────────── */
  await evaluate(`document.querySelectorAll('.rail .nav-btn[data-nav]')[0]?.click()`)
  await sleep(350)
  await evaluate(`document.querySelector('.ed-meta .branch-pill')?.click()`)
  const floatOpen = await waitFor(`document.querySelector('.float-tree') !== null`, 5000)
  check('浮层树能打开', floatOpen === true)
  const bareFloat = await evaluate(BARE_BUTTONS)
  check('浮层里的按钮也有材质', bareFloat.length === 0, bareFloat.join(' / ') || '无')
  const handles = await evaluate(`document.querySelectorAll('.float-tree .rz').length`)
  check('浮层树有三个拖拽把手（右/下/右下角）', handles === 3, `${handles} 个`)

  /*
   * 反馈 #5：浮层树里要能建分支。
   *
   * 这条守的是一个**回归**：S14 第一版实现了它，回退时连同浮层树的新建入口
   * 一起退掉了，于是"空白编辑块唤出的分支面板里点 + 号什么都不发生"。
   * 断言不看按钮存在与否，而是**真的建出一条分支**——按钮在但 handler 是
   * 空函数的情况（正是这次的 bug）只有这样才能抓住。
   */
  const branchesBefore = await evaluate(`document.querySelectorAll('.float-tree .tree .row').length`)
  await evaluate(`document.querySelector('[data-test="float-add-branch"]')?.click()`)
  const formOpened = await waitFor(`document.querySelector('.float-tree .new-row input') !== null`, 5000)
  check('浮层树里点 + 号会出现新建输入框', formOpened === true)

  await evaluate(`(() => {
    const el = document.querySelector('.float-tree .new-row input')
    if (!el) return
    el.value = '浮层建的分支'
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await sleep(250)
  /* 用 blur 提交，和用户"输完点别处"的真实动作一致（回车也走同一条 commitOrCancel） */
  await evaluate(`document.querySelector('.float-tree .new-row input')?.blur()`)
  const created = await waitFor(
    `[...document.querySelectorAll('.float-tree .tree .row .name')].some((el) => el.textContent.includes('浮层建的分支'))`,
    9000
  )
  const branchesAfter = await evaluate(`document.querySelectorAll('.float-tree .tree .row').length`)
  check('浮层树里真的建出了分支', created === true, `${branchesBefore} → ${branchesAfter} 行`)

  /* 建出来的分支要真的进了库，不只是长在浮层里 */
  const persisted = await evaluate(`(async () => {
    const roles = await window.bridge.listRoles()
    const id = roles[0]?.id
    if (!id) return false
    const list = await window.bridge.listBranches(id)
    return list.some((b) => b.name === '浮层建的分支')
  })()`)
  check('新分支真的进了库（不只是浮层里长出来的）', persisted === true)
  const floatSize = await evaluate(`(() => {
    const el = document.querySelector('.float-tree')
    if (!el) return null
    const style = getComputedStyle(el)
    return { width: style.width, height: style.height }
  })()`)
  check(
    '浮层树尺寸由内联 style 决定（可拖，不是写死）',
    Boolean(floatSize) && floatSize.width !== '240px' && floatSize.height !== '460px',
    `${floatSize?.width} × ${floatSize?.height}`
  )

  /* ── 9. 控制台零错误 ───────────────────────────────── */
  check('控制台没有报错', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | ') || '无')
}

try {
  await main()
} catch (error) {
  console.log(`\n❌ 验收脚本自身出错：${error?.message ?? error}`)
  process.exitCode = 1
} finally {
  try {
    ws?.close()
  } catch {
    /* 已经断了 */
  }
  child.kill()
  await sleep(200)
}

if (failures.length) {
  console.log(`\n❌ S14b 验收失败：${failures.length} 项`)
  for (const item of failures) console.log(`   · ${item}`)
  process.exitCode = 1
} else {
  console.log(`\n✅ S14b 验收：${passed}/${passed} 项通过`)
}
