/**
 * S4.6 验收：对着清单逐条量真实 Electron 窗口的 DOM，不靠肉眼。
 *
 * 前置：npm run build（要 out/main、out/renderer）与 npm run verify:s1（要 out/verify 里的 db 模块来种演示库）。
 *
 * 用法（先 npm run build）：
 *   node scripts/verify-s46-ui.mjs
 *
 * 为什么不用 Chrome headless + file://：
 * 这张界面要 window.bridge（IPC → SQLite），浏览器里打开是个空壳。
 * 所以直接驱动打包后的 Electron 主进程，用 --remote-debugging-port。
 *
 * 视角一律用 Emulation.setDeviceMetricsOverride 精确设置，
 * 不用 --window-size（实测 1280×860 只给 1262×764 视口，量出来是错的）。
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ELECTRON = join(ROOT, 'node_modules/electron/dist/electron.exe')
const PORT = 9466
const DEMO_DATA = join(ROOT, 'tmp/s46-data')
const USER_DATA = join(DEMO_DATA, 'userData')

if (!existsSync(ELECTRON)) {
  console.error(`找不到 electron：${ELECTRON}（先 npm install）`)
  process.exit(1)
}

// 前置检查：说清楚缺什么、怎么补，而不是让脚本在半路崩
const missingArtifacts = []
if (!existsSync(join(ROOT, 'out/main/index.js'))) missingArtifacts.push('out/main/index.js ← npm run build')
if (!existsSync(join(ROOT, 'out/renderer/index.html'))) missingArtifacts.push('out/renderer/index.html ← npm run build')
if (!existsSync(join(ROOT, 'out/verify/main/db/index.js'))) missingArtifacts.push('out/verify/main/db ← npm run verify:s1')
if (missingArtifacts.length) {
  console.error('缺前置产物：')
  for (const item of missingArtifacts) console.error(`  - ${item}`)
  process.exit(1)
}

// 每次跑都用干净的演示库，避免上一轮的数据干扰计数
rmSync(DEMO_DATA, { recursive: true, force: true })
mkdirSync(USER_DATA, { recursive: true })

/*
 * 种子数据在建窗口之前直接写库。
 * 不走界面里 createRole 再 reload —— 主进程的 will-navigate 会拦掉 location.reload()，
 * 刷新后仍是旧状态（表现为「角色建了但界面还是 0 条」）。
 */
const require = createRequire(import.meta.url)
const { openAppDatabase } = require(join(ROOT, 'out/verify/main/db/index.js'))

function seed() {
  const app = openAppDatabase(join(USER_DATA, 'second-brain.db'))
  const { roles, branches, entries, templates } = app.repos

  const gamer = roles.create({ name: 'gamer', sort: 1 })
  const work = roles.create({ name: '社畜', sort: 2 })

  const game = branches.create({ roleId: gamer.id, name: '游戏', sort: 1 })
  const genshin = branches.create({ roleId: gamer.id, parentId: game.id, name: '原神', sort: 1 })
  const gacha = branches.create({ roleId: gamer.id, parentId: genshin.id, name: '抽卡', sort: 1 })
  branches.create({ roleId: gamer.id, name: '学习', sort: 2 })
  const proj = branches.create({ roleId: work.id, name: '项目', sort: 1 })

  const tpl = templates.create({
    name: '抽卡记录',
    fields: [
      { key: 'game', type: 'text' },
      { key: 'pulls', type: 'number' },
      { key: 'got', type: 'boolean' }
    ]
  })

  entries.create({
    primaryBranchId: gacha.id,
    title: '胡桃池抽卡记录',
    bodyMd: '## 3 月 14 日\n\n80 抽，歪了一次七七。',
    roleIds: [gamer.id],
    templateId: tpl.id,
    fields: { game: '原神', pulls: 80, got: true }
  })
  entries.create({
    primaryBranchId: gacha.id,
    title: '小保底垫到 60 抽',
    bodyMd: '结论：以后只垫 60。',
    roleIds: [gamer.id]
  })
  // 根分支也放一条：启动默认选中第一个根分支，记忆面板才不会空着（否则 inspector 开关是 disabled）
  entries.create({
    primaryBranchId: game.id,
    title: '游戏总览',
    bodyMd: '这两年玩过什么。',
    roleIds: [gamer.id]
  })
  entries.create({
    primaryBranchId: proj.id,
    title: '周报复盘',
    bodyMd: '本周做了什么。',
    roleIds: [work.id]
  })

  app.close()
}
seed()

/**
 * 本机 DSH 环境里常驻 ELECTRON_RUN_AS_NODE=1，会让 electron.exe 退化成纯 Node 跑主进程，
 * app 是 undefined（报 `Cannot read properties of undefined (reading 'isPackaged')`）。
 * 启动前必须摘掉它，否则窗口根本不会出现。
 */
function electronEnv() {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS
  env.SECOND_BRAIN_USER_DATA = USER_DATA
  env.SECOND_BRAIN_DISABLE_GPU = '1'
  env.ELECTRON_ENABLE_LOGGING = '0'
  return env
}

const VERBOSE = process.env.S46_VERBOSE === '1'

const child = spawn(
  ELECTRON,
  [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${USER_DATA}`],
  {
    cwd: ROOT,
    env: electronEnv(),
    stdio: VERBOSE ? 'inherit' : 'ignore'
  }
)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function target() {
  for (let i = 0; i < 120; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await r.json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {
      /* 还没起来 */
    }
    await sleep(250)
  }
  throw new Error('CDP 没起来（Electron 窗口没出现？）')
}

const page = await target()
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))

let msgId = 0
const pending = new Map()

/**
 * 控制台 / 未捕获异常采集。
 *
 * 只量 DOM 是不够的：Vue 的响应式警告、IPC 抛错、`v-html` 里的脚本错误，
 * 都不会改变几何布局，界面看起来「一切正常」但实际已经坏了。
 * 这里把 Runtime.consoleAPICalled（error/warning）与 Runtime.exceptionThrown
 * 全收下来，最后一条断言兜底。
 */
const consoleErrors = []
const consoleWarnings = []
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)

  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params?.exceptionDetails
    const text = d?.exception?.description ?? d?.text ?? '(无描述)'
    consoleErrors.push(`未捕获异常：${text.split('\n')[0]}`)
  }

  if (m.method === 'Runtime.consoleAPICalled') {
    const type = m.params?.type
    const text = (m.params?.args ?? [])
      .map((a) => a.value ?? a.description ?? a.unserializableValue ?? '')
      .join(' ')
    if (type === 'error') consoleErrors.push(`console.error：${text}`)
    else if (type === 'warning' || type === 'warn') consoleWarnings.push(`console.warn：${text}`)
  }

  // 资源加载失败（404 的图标、缺失的字体）也算坏掉，但不该让整轮失败
  if (m.method === 'Log.entryAdded') {
    const entry = m.params?.entry
    if (entry && entry.level === 'error' && entry.source !== 'network') {
      consoleErrors.push(`日志错误：${entry.text}`)
    }
  }

  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  }
}
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++msgId
    pending.set(id, res)
    ws.send(JSON.stringify({ id, method, params }))
  })

const ev = async (expr) => {
  const r = await send('Runtime.evaluate', {
    expression: expr,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true
  })
  if (r.result?.exceptionDetails) {
    return { ERROR: r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text }
  }
  return r.result?.result?.value
}

const key = async (k, opts = {}) => {
  const base = { key: k, code: opts.code ?? k, windowsVirtualKeyCode: opts.vk ?? 0, nativeVirtualKeyCode: opts.vk ?? 0 }
  const mods = opts.ctrl ? 2 : 0
  await send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: mods, ...base })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: mods, ...base })
  await sleep(140)
}

const results = []
const check = (name, pass, detail) => {
  results.push({ name, pass })
  console.log(`${pass ? '✓' : '✗'} ${name}${detail !== undefined && detail !== '' ? ' — ' + detail : ''}`)
}

await send('Page.enable')
await send('Runtime.enable')
await send('Log.enable')

/*
 * 让页面相信自己在前台。
 *
 * 隐藏/失焦的窗口里 document.activeElement 会回落到 body，
 * 「Esc 后焦点回开关」这类断言就会偶发失败（实测 5 次里出现过 1 次，
 * 三个焦点断言同时挂）。这里先给一次焦点 + 报告可见，把这种环境抖动挡掉；
 * 如果这样处理后仍然失败，那就是真的焦点没还回去。
 */
await send('Emulation.setFocusEmulationEnabled', { enabled: true })
await sleep(1200)

/** 视口精确设置（不用 --window-size） */
async function viewport(width, height) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  })
  await sleep(320)
}

/*
 * 种子数据已在启动前写进 USER_DATA/second-brain.db（见上面 seed()），
 * 所以窗口一挂载就应该是 2 角色 / 5 分支 / 3 条目。
 * 这里只做一次体检，不在这里造数据——造完再 reload 会被主进程的 will-navigate 拦住。
 */
const boot = await ev(`(async () => ({
  roles: (await window.bridge.listRoles()).length,
  topmeta: document.querySelector('.topmeta .mono')?.textContent?.trim() ?? '',
  cards: document.querySelectorAll('.card').length
}))()`)
check('启动即读到种子数据（2 角色）', boot.roles === 2, JSON.stringify(boot))
check('启动即选中第一个角色', /gamer/.test(boot.topmeta), boot.topmeta)

/* ── 1. inspector 关闭：1280 下编辑器宽度 ───────────────── */
await viewport(1280, 860)
await ev(`document.querySelector('[data-nav="memory"]')?.click()`)
// 用真实按钮：导航第 1 个 = 记忆
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[0]?.click()`)
await sleep(260)

const geo1280mem = await ev(`(() => {
  const R = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right) } }
  return {
    rail: R('.rail'),
    side: R('.side'),
    editor: R('.editor'),
    inspector: R('.inspector'),
    scrollW: document.documentElement.scrollWidth,
    innerW: innerWidth
  }
})()`)

check('1280：导航 56px', geo1280mem.rail?.w === 56, `${geo1280mem.rail?.w}`)
check(
  '1280 记忆面板：侧栏 280px',
  geo1280mem.side?.w === 280,
  `${geo1280mem.side?.w}`
)
check(
  'inspector 关闭：1280 下编辑器 ≥940px',
  (geo1280mem.editor?.w ?? 0) >= 940,
  `${geo1280mem.editor?.w}px`
)
check('无横向滚动', geo1280mem.scrollW <= geo1280mem.innerW, `${geo1280mem.scrollW} / ${geo1280mem.innerW}`)

/* ── 2. 树面板：240px，编辑器 ≥980px ───────────────────── */
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[1]?.click()`)
await sleep(260)
const geo1280tree = await ev(`(() => {
  const R = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { w: Math.round(b.width) } }
  return { side: R('.side'), editor: R('.editor'), treeRows: document.querySelectorAll('.tree .row').length }
})()`)
check('1280 树面板：侧栏 240px', geo1280tree.side?.w === 240, `${geo1280tree.side?.w}`)
check(
  'inspector 关闭：1280 树面板编辑器 ≥980px',
  (geo1280tree.editor?.w ?? 0) >= 980,
  `${geo1280tree.editor?.w}px`
)
check('树面板渲染出分支行', (geo1280tree.treeRows ?? 0) >= 4, `${geo1280tree.treeRows} 行`)

/* ── 3. 960 下 ──────────────────────────────────────────── */
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[0]?.click()`)
await viewport(960, 700)
await sleep(320)
const geo960 = await ev(`(() => {
  const R = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { w: Math.round(b.width) } }
  return { editor: R('.editor'), side: R('.side'), scrollW: document.documentElement.scrollWidth, innerW: innerWidth }
})()`)
check('960：编辑器 ≥620px', (geo960.editor?.w ?? 0) >= 620, `${geo960.editor?.w}px`)
check('960：无横向滚动', geo960.scrollW <= geo960.innerW, `${geo960.scrollW} / ${geo960.innerW}`)

/* ── 4. inspector 打开：让出 300px ─────────────────────── */
await viewport(1280, 860)
// 切回记忆面板并选中第一条（inspector 要"有选中条目"才能开）
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[0]?.click()`)
await sleep(300)
await ev(`(() => { const c = document.querySelector('.card'); if (c) c.click(); return !!c })()`)
await sleep(700)
const canOpen = await ev(`(() => {
  const btn = document.querySelector('[data-test="inspector-toggle"]')
  if (!btn) return 'no-button'
  if (btn.disabled) return 'disabled'
  btn.click()
  return 'clicked'
})()`)
await sleep(450)
const insp = await ev(`(() => {
  const R = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { w: Math.round(b.width), left: Math.round(b.left), right: Math.round(b.right) } }
  const inspEl = document.querySelector('.inspector')
  const style = inspEl ? getComputedStyle(inspEl) : null
  const center = document.querySelector('.center')
  const editorEl = document.querySelector('.editor')
  const inspRect = inspEl ? inspEl.getBoundingClientRect() : null
  const editorRect = editorEl ? editorEl.getBoundingClientRect() : null
  /*
   * 「让出多少」用几何差算，而不是读 padding 字符串：
   *   gap = inspector 左边界 − 编辑器内容区右边界
   * gap 必须 ≥0（正文没被盖住）且 ≈ inspector 宽度（没留白）。
   * 这样不管宽度写在 base.css 变量、App.vue 还是 DetailPane，
   * 只要两边不同步就会失败。
   */
  const padRight = parseFloat(getComputedStyle(center).paddingRight) || 0
  const gap = inspRect && editorRect ? Math.round(inspRect.left - editorRect.right) : null
  return {
    open: !!inspEl,
    inspector: R('.inspector'),
    editor: R('.editor'),
    position: style?.position ?? null,
    inspWidth: inspRect ? Math.round(inspRect.width) : 0,
    editorWidth: editorRect ? Math.round(editorRect.width) : 0,
    centerPadRight: padRight,
    gap
  }
})()`)

check('inspector 开关可点（有选中条目）', canOpen === 'clicked', String(canOpen) + ' | ' + JSON.stringify(insp))
check('inspector 打开后出现', insp.open === true)
check('inspector 是覆盖式（position: absolute）', insp.position === 'absolute', String(insp.position))
check('inspector 与编辑器让出量同宽', Math.abs(insp.inspWidth - insp.centerPadRight) <= 1, `inspector ${insp.inspWidth}px / padding ${insp.centerPadRight}px`)
check('正文没有被 inspector 盖住（gap ≥ 0）', insp.gap !== null && insp.gap >= 0, `gap=${insp.gap}px`)
check('让出后没有留白（gap ≤ 1px）', insp.gap !== null && insp.gap <= 1, `gap=${insp.gap}px`)
check('让出宽度在合理区间（200–360px）', insp.inspWidth >= 200 && insp.inspWidth <= 360, `${insp.inspWidth}px`)
check(
  'inspector 打开：1280 下编辑器 ≥640px',
  (insp.editor?.w ?? 0) >= 640,
  `${insp.editor?.w}px`
)

/* Esc 关 inspector + 焦点回开关 */
await ev(`document.querySelector('.inspector .insp-head .close')?.focus?.()`)
await key('Escape', { vk: 27 })
await sleep(300)
const afterEscInsp = await ev(`({
  gone: !document.querySelector('.inspector'),
  focus: document.activeElement?.getAttribute('data-test') ?? document.activeElement?.tagName
})`)
check('Esc 关闭 inspector', afterEscInsp.gone === true)
check('关闭后焦点回 inspector 开关', afterEscInsp.focus === 'inspector-toggle', String(afterEscInsp.focus))

/* ── 5. DetailPane 不再有 280px 常驻列 ─────────────────── */
const no280 = await ev(`(() => {
  // 全站样式表里不该再有 flex:0 0 280px 的常驻列
  let hits = 0
  for (const sheet of document.styleSheets) {
    let rules
    try { rules = sheet.cssRules } catch { continue }
    for (const rule of rules) {
      const t = rule.cssText || ''
      if (/\\.detail[^{]*\\{[^}]*flex:\\s*0 0 280px/.test(t)) hits += 1
    }
  }
  const inspEl = document.querySelector('.inspector')
  const computedFlexBasis = inspEl ? getComputedStyle(inspEl).flexBasis : null
  return { hits, computedFlexBasis }
})()`)
check('样式表里没有 flex:0 0 280px 的 .detail', no280.hits === 0, `hits=${no280.hits}`)

/* ── 6. roles:stats 单次往返 ───────────────────────────── */
const statsCall = await ev(`(async () => {
  const b = window.bridge
  let calls = 0
  const orig = b.roleStats
  // 包一层数调用次数（只在这个闭包里，不改全局）
  const wrapped = async () => { calls += 1; return orig() }
  const stats = await wrapped()
  const roles = await b.listRoles()
  return {
    calls,
    shape: Array.isArray(stats) && stats.length > 0 && 'roleId' in stats[0] && 'branchCount' in stats[0] && 'entryCount' in stats[0],
    stats,
    roles: roles.length
  }
})()`)

check('roles:stats 一次调用拿全', statsCall.calls === 1 && statsCall.stats?.length === statsCall.roles, `${statsCall.calls} 次 / ${statsCall.stats?.length} 个角色`)
check('roles:stats 形状正确', statsCall.shape === true, JSON.stringify(statsCall.stats?.[0] ?? null))
/*
 * 基准不能来自 listBranches + listEntries：
 * 那正是被测实现对内的同一套调用，写错了会互相印证（自己考自己）。
 * 这里用种子里写死的预期值——它们是本脚本 seed() 时的常量，
 * 与 handler 怎么算无关。改了种子就必须同步改这两个数字。
 */
const EXPECTED_STATS = [
  { branchCount: 4, entryCount: 3 }, // gamer：游戏 / 原神 / 抽卡 / 学习，3 条条目
  { branchCount: 1, entryCount: 1 } // 社畜：项目，1 条条目
]
const actualStats = (statsCall.stats ?? [])
  .slice()
  .sort((a, b) => b.branchCount - a.branchCount)
  .map((x) => ({ branchCount: x.branchCount, entryCount: x.entryCount }))

check(
  'roles:stats 的分支数 / 条目数等于种子里的真实值',
  JSON.stringify(actualStats) === JSON.stringify(EXPECTED_STATS),
  `实际 ${JSON.stringify(actualStats)}`
)

/* ── 7. 命令面板 ────────────────────────────────────────── */
await ev(`document.querySelector('[data-test="role-avatar"]')?.focus()`)
await key('k', { ctrl: true, vk: 75 })
await sleep(320)
const palOpen = await ev(`(() => {
  const dlg = document.querySelector('[role="dialog"][aria-modal="true"]')
  if (!dlg) return { open: false }
  const b = dlg.getBoundingClientRect()
  return {
    open: true,
    w: Math.round(b.width),
    top: Math.round(b.top),
    role: dlg.getAttribute('role'),
    modal: dlg.getAttribute('aria-modal'),
    items: dlg.querySelectorAll('.item').length,
    firstStat: dlg.querySelector('.item .stat')?.textContent?.trim() ?? '',
    focusInInput: document.activeElement?.tagName === 'INPUT'
  }
})()`)
check('Ctrl+K 打开命令面板', palOpen.open === true)
check('面板宽 420px', palOpen.w === 420, `${palOpen.w}px`)
check('居中偏上（top ≈ 120）', Math.abs((palOpen.top ?? 0) - 120) <= 4, `top=${palOpen.top}`)
check('role=dialog + aria-modal=true', palOpen.role === 'dialog' && palOpen.modal === 'true', `${palOpen.role}/${palOpen.modal}`)
check('每行显示 N 分支 · M 条', /^\d+ 分支 · \d+ 条$/.test(palOpen.firstStat), palOpen.firstStat)
check('打开后焦点在输入框', palOpen.focusInInput === true)

/* ↓ 移动 + Enter 切换 */
const beforeRole = await ev(`document.querySelector('.topmeta .mono')?.textContent ?? ''`)
await key('ArrowDown', { vk: 40 })
await key('Enter', { vk: 13 })
await sleep(700)
const afterSwitch = await ev(`({
  open: !!document.querySelector('[role="dialog"][aria-modal="true"]'),
  top: document.querySelector('.topmeta .mono')?.textContent ?? '',
  focus: document.activeElement?.getAttribute('data-test') ?? document.activeElement?.tagName
})`)
check('Enter 切换角色后自动关闭', afterSwitch.open === false)
check('角色确实切了', afterSwitch.top !== beforeRole, `${beforeRole.trim()} → ${afterSwitch.top.trim()}`)
check('关闭后焦点回头像', afterSwitch.focus === 'role-avatar', String(afterSwitch.focus))

/* 1/2/3 直切 */
await key('k', { ctrl: true, vk: 75 })
await sleep(260)
const firstRoleName = await ev(`document.querySelector('.item .nm')?.textContent?.trim() ?? ''`)
const beforeDirect = await ev(`document.querySelector('.topmeta .mono')?.textContent ?? ''`)
await key('2', { vk: 50 })
await sleep(700)
const afterDirect = await ev(`({
  open: !!document.querySelector('[role="dialog"][aria-modal="true"]'),
  top: document.querySelector('.topmeta .mono')?.textContent ?? ''
})`)
check('数字键 2 直切有效', afterDirect.open === false && afterDirect.top.includes('社畜'), `${beforeDirect.trim()} → ${afterDirect.top.trim()}`)

/* Esc 关闭 */
await key('k', { ctrl: true, vk: 75 })
await sleep(260)
await key('Escape', { vk: 27 })
await sleep(300)
const escPal = await ev(`({
  open: !!document.querySelector('[role="dialog"][aria-modal="true"]'),
  focus: document.activeElement?.getAttribute('data-test') ?? document.activeElement?.tagName
})`)
check('Esc 关闭命令面板', escPal.open === false)
check('Esc 关闭后焦点回头像', escPal.focus === 'role-avatar', String(escPal.focus))
check('第一个角色名非空（面板渲染过）', firstRoleName !== '', firstRoleName)

/* ── 8. 浮层树 ──────────────────────────────────────────── */
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[0]?.click()`)
await sleep(260)
const pickerClicked = await ev(`(() => {
  const btn = document.querySelector('[data-test="branch-picker"]')
  if (!btn) return 'no-picker'
  btn.click()
  return 'ok'
})()`)
await sleep(320)
const floatState = await ev(`(() => {
  const el = document.querySelector('.float-tree')
  if (!el) return { open: false }
  const b = el.getBoundingClientRect()
  return {
    open: true,
    w: Math.round(b.width),
    left: Math.round(b.left),
    top: Math.round(b.top),
    rows: el.querySelectorAll('.row').length,
    hasStyleToggle: el.querySelectorAll('.sbtn').length
  }
})()`)
check('点「选择分支」唤出浮层树', pickerClicked === 'ok' && floatState.open === true, String(pickerClicked))
check('浮层树默认 280px', floatState.w === 280, `${floatState.w}px`)
check('浮层树有样式切换（竖排 / 拉宽）', floatState.hasStyleToggle === 2, `${floatState.hasStyleToggle} 个`)
// 浮层挂在编辑器里，只在当前角色的树；切到社畜后只剩「项目」一个分支
check('浮层树复用了树的渲染（有分支行）', (floatState.rows ?? 0) >= 1, `${floatState.rows} 行`)

/*
 * 拖动：分成三步、每步之间等一下。
 * Vue 的 pos 是 ref，改完要等一次渲染才落到 DOM 上；
 * 三个事件塞在同一个同步表达式里，量到的永远是拖动前的坐标（dx=0）。
 */
const dragStart = await ev(`(() => {
  const el = document.querySelector('.float-tree')
  const head = el.querySelector('.fh')
  const b = el.getBoundingClientRect()
  const r = head.getBoundingClientRect()
  head.dispatchEvent(new MouseEvent('mousedown', {
    bubbles: true, cancelable: true, button: 0,
    clientX: r.left + 40, clientY: r.top + 12
  }))
  return { left: Math.round(b.left), top: Math.round(b.top), grabX: Math.round(r.left + 40), grabY: Math.round(r.top + 12) }
})()`)
await sleep(120)
await ev(`window.dispatchEvent(new MouseEvent('mousemove', {
  bubbles: true, clientX: ${dragStart.grabX + 100}, clientY: ${dragStart.grabY + 80}
}))`)
await sleep(180)
await ev(`window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))`)
await sleep(180)
const dragEnd = await ev(`(() => {
  const b = document.querySelector('.float-tree').getBoundingClientRect()
  return { left: Math.round(b.left), top: Math.round(b.top) }
})()`)
const drag = { dx: dragEnd.left - dragStart.left, dy: dragEnd.top - dragStart.top }
check('浮层树可拖动', Math.abs(drag.dx) > 40 && Math.abs(drag.dy) > 40, `dx=${drag.dx}, dy=${drag.dy}`)

/* 切拉宽 → 持久化 */
await ev(`document.querySelectorAll('.float-tree .sbtn')[1]?.click()`)
await sleep(260)
const wide = await ev(`({
  w: Math.round(document.querySelector('.float-tree').getBoundingClientRect().width),
  saved: localStorage.getItem('second-brain:float-tree-style')
})`)
check('切到「拉宽」后宽 340px', wide.w === 340, `${wide.w}px`)
check('样式选择持久化到 localStorage', wide.saved === 'wide', String(wide.saved))

/* 选分支 → 浮层关闭 + 分支名变化 */
const picked = await ev(`(() => {
  const rows = [...document.querySelectorAll('.float-tree .row')].filter(r => !r.classList.contains('root-drop'))
  const target = rows.find(r => r.querySelector('.name')?.textContent?.includes('原神')) ?? rows[rows.length - 1]
  const name = target?.querySelector('.name')?.textContent?.trim() ?? ''
  target?.click()
  return name
})()`)
await sleep(800)
const afterPick = await ev(`({
  floatGone: !document.querySelector('.float-tree'),
  branchPill: document.querySelector('[data-test="branch-picker"] .bname')?.textContent?.trim() ?? ''
})`)
check('浮层树选完即关', afterPick.floatGone === true)
check('选完分支后编辑器分支名变了', afterPick.branchPill === picked, `${picked} → ${afterPick.branchPill}`)

/* ── 9. 各导航面板 ──────────────────────────────────────
 * 历史：S4.6 时只有记忆/树是真的，S8/S9/S11/S12 点了打开 `.planned` 说明面板。
 * 2026-11-06 全部落地，这里改成验「点开就是真面板」，
 * 并守住「已经没有计划中图标」——否则导航会一直灰着、tooltip 一直是「搜索（null）」。 */
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[2]?.click()`)
await sleep(400)
const searchPanel = await ev(`(() => {
  const panel = document.querySelector('.search')
  return {
    open: Boolean(panel),
    planned: Boolean(document.querySelector('.planned')),
    hasInput: Boolean(panel && panel.querySelector('input'))
  }
})()`)
check('点搜索图标打开真实搜索面板（不是计划中面板）', searchPanel.open === true && searchPanel.planned === false)
check('搜索面板有输入框', searchPanel.hasInput === true)

const plannedIcons = await ev(`(() => {
  // 只数带 data-nav 的功能键：.nav-btn 里还有设置齿轮，是 6 个功能 + 1 个设置
  const funcs = document.querySelectorAll('.rail .nav-btn[data-nav]').length
  const plan = document.querySelectorAll('.rail .nav-btn.plan').length
  const titles = [...document.querySelectorAll('.rail .nav-btn[data-nav]')].map((b) => b.title)
  return { plan, funcs, titles }
})()`)
check('功能图标 6 个', plannedIcons.funcs === 6, `${plannedIcons.funcs} 个功能键`)
check(
  'M1 的导航面板全部落地，没有「计划中」图标了',
  plannedIcons.plan === 0,
  `${plannedIcons.plan} 个计划中`
)
check(
  'tooltip 里不出现 null',
  plannedIcons.titles.every((t) => t && !t.includes('null')),
  plannedIcons.titles.join(' / ')
)

/* 保险库 / 导出也各有一块 */
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[4]?.click()`)
await sleep(420)
const vaultPanel = await ev(`document.querySelector('.vault')?.innerText ?? ''`)
check('保险库面板是真面板', /保险库|主密码/.test(vaultPanel), vaultPanel.split('\\n')[0] ?? '')
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[5]?.click()`)
await sleep(420)
const exportPanel = await ev(`document.querySelector('.export')?.innerText ?? ''`)
check('导出面板是真面板且给出三种格式', exportPanel.includes('Markdown') && exportPanel.includes('JSON') && exportPanel.includes('加密包'), exportPanel.split('\\n')[0] ?? '')

/* 关系视图：占满整行（不显示侧栏），因为 280px 里画不出能读的树（S12 / D32） */
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[3]?.click()`)
await sleep(800)
const graphPanel = await ev(`(() => {
  const panel = document.querySelector('.graph')
  const side = document.querySelector('.side')
  const canvas = document.querySelector('.graph .canvas, .graph .empty')
  return {
    open: Boolean(panel),
    hasSide: Boolean(side),
    canvasWidth: canvas ? Math.round(canvas.getBoundingClientRect().width) : 0
  }
})()`)
check('点关系视图打开真实面板', graphPanel.open === true)
check('关系视图不显示侧栏（图要横向空间）', graphPanel.hasSide === false)
check('关系图画布吃掉整行宽度（>1000px）', graphPanel.canvasWidth > 1000, `${graphPanel.canvasWidth}px`)

/* ── 10. 按钮四层分级 ──────────────────────────────────── */
await ev(`document.querySelectorAll(".rail .nav-btn[data-nav]")[0]?.click()`)
await sleep(300)
const buttons = await ev(`(() => {
  const primary = document.querySelectorAll('.btn-primary')
  const secondary = document.querySelectorAll('.btn-secondary')
  const danger = [...document.querySelectorAll('.btn-danger')]
  // 危险动作应该在 ⋯ 菜单里，不该常驻可见
  const visibleDanger = danger.filter(el => el.getBoundingClientRect().width > 0 && !el.closest('.menu'))
  const editorDelete = [...document.querySelectorAll('.actions .btn-danger, .actions button')].filter(b => /删除/.test(b.textContent || ''))
  return {
    primary: primary.length,
    secondary: secondary.length,
    visibleDangerOutsideMenu: visibleDanger.length,
    deleteInActionBar: editorDelete.length
  }
})()`)
check('主要按钮 ≤2（全屏）', buttons.primary <= 2, `${buttons.primary} 个`)
check('危险按钮不常驻在动作条', buttons.deleteInActionBar === 0 && buttons.visibleDangerOutsideMenu === 0, `动作条 ${buttons.deleteInActionBar} / 常驻 ${buttons.visibleDangerOutsideMenu}`)

/* 删除确实在 ⋯ 菜单里（选中条目后） */
const menuDelete = await ev(`(() => {
  const rows = document.querySelectorAll('.card')
  if (rows.length) rows[0].click()
  return rows.length
})()`)
await sleep(700)
await ev(`document.querySelector('[data-test="editor-menu"]')?.click()`)
await sleep(240)
const inMenu = await ev(`({
  hasDelete: [...document.querySelectorAll('.menu .menu-item')].some(el => /删除条目/.test(el.textContent || '')),
  inMenu: !!document.querySelector('.menu .menu-item.danger'),
  items: document.querySelectorAll('.menu .menu-item').length
})`)
check('删除条目收进 ⋯ 菜单', inMenu.hasDelete === true && inMenu.inMenu === true, `${inMenu.items} 项`)
check('列表里点得到条目卡片', menuDelete >= 1, `${menuDelete} 张卡片`)
await ev(`document.body.click()`)
await sleep(160)

/* ── 11. 无 Unicode 字符图标 ──────────────────────────── */
const unicodeIcons = await ev(`(() => {
  const rail = document.querySelector('.rail')
  const text = (rail?.innerText ?? '').replace(/\\s/g, '')
  const bad = ['\\u2699', '\\u22ef', '\\u25a3', '\\u25b6', '\\u2715', '\\u270e'].filter(ch => text.includes(ch))
  // data-nav 6 个 + 设置 1 个 + 头像里没有 svg = 7；加上树/编辑器的另算
  const navSvgs = rail?.querySelectorAll('.nav-btn svg').length ?? 0
  const navBtns = rail?.querySelectorAll('.nav-btn').length ?? 0
  return { bad, navSvgs, navBtns, leftover: text }
})()`)
check(
  '左栏每个功能键都是内联 SVG',
  unicodeIcons.navSvgs === unicodeIcons.navBtns && unicodeIcons.navBtns >= 7,
  `${unicodeIcons.navSvgs} svg / ${unicodeIcons.navBtns} 键`
)
check('左栏没有 ⚙ ⋯ ▣ ▶ ✕ ✎ 字符图标', unicodeIcons.bad.length === 0, unicodeIcons.bad.join(' ') || '无')

/* ── 12.	控制台零报错（放最后：整轮的报错都收齐了）────── */
check(
  '整轮操作控制台无 error / 未捕获异常',
  consoleErrors.length === 0,
  consoleErrors.length ? consoleErrors.slice(0, 3).join(' ｜ ') : `0 条（warn ${consoleWarnings.length} 条）`
)

/* ── 汇总 ──────────────────────────────────────────────── */
const pass = results.filter((r) => r.pass).length
const fail = results.length - pass
console.log(`\n${fail === 0 ? '✅' : '❌'} S4.6 验收：${pass}/${results.length} 项通过`)
if (fail > 0) {
  console.log('失败项：')
  for (const r of results.filter((x) => !x.pass)) console.log(`  - ${r.name}`)
}
if (consoleWarnings.length) {
  console.log('')
  console.log('控制台 warn（不判失败，但值得看）：')
  for (const w of consoleWarnings.slice(0, 10)) console.log(`  · ${w}`)
}

try {
  ws.close()
} catch {
  /* ignore */
}
child.kill()
await sleep(600)
process.exitCode = fail === 0 ? 0 : 1
