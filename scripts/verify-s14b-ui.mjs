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
import { sleep } from './electron-ui-cdp.mjs'
import { withS14bElectron } from './s14b-electron-fixture.mjs'
import { runActionButtonChecks } from './verify-s14b-actions.mjs'
import { runSettingsCategoryChecks } from './verify-s14b-settings.mjs'
import { runThemeChecks, runThemeStartupChecks } from './verify-s14b-theme.mjs'
import { runPasteImageChecks } from './verify-s14b-paste.mjs'
import { runEditorTabChecks } from './verify-s14b-tabs.mjs'
import { runUiScaleChecks } from './verify-s14b-uiscale.mjs'
import { runEditorZoomChecks } from './verify-s14b-zoom.mjs'
import { BARE_BUTTONS_PROBE, runButtonMaterialChecks } from './verify-s14b-buttons.mjs'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const THEME_ONLY = process.argv.includes('--theme-only')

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

/* ── 种子：两个角色、四个分支、两条条目（带模板字段，好让复选框/日期/下拉都出现）── */
function seed(userData) {
  const require = createRequire(import.meta.url)
  const { openAppDatabase } = require(join(ROOT, 'out/verify/main/db/index.js'))
  const app = openAppDatabase(join(userData, 'second-brain.db'))
  const { roles, branches, entries, templates } = app.repos
  try {
    const gamer = roles.create({ name: '玩家小林', sort: 1 }) // 哈希命中旧暖金槽
    const work = roles.create({ name: 'work', sort: 2 })
    const game = branches.create({ roleId: gamer.id, name: '游戏', sort: 1 })
    const genshin = branches.create({ roleId: gamer.id, parentId: game.id, name: '原神', sort: 1 })
    const gacha = branches.create({ roleId: gamer.id, parentId: genshin.id, name: '抽卡', sort: 1 })
    branches.create({ roleId: gamer.id, name: '加密演示分支', securityOverride: 'encrypted', sort: 2 })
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
    writeFileSync(join(userData, 'import-job.json'), JSON.stringify({
      id: 'verify-theme-errors',
      createdAt: Date.now(),
      roleId: gamer.id,
      branchId: gacha.id,
      items: [
        { id: 'ready', path: join(userData, 'ready.md'), name: 'ready.md', kind: 'text', status: 'ready', selected: false },
        { id: 'failed', path: join(userData, 'failed.md'), name: 'failed.md', kind: 'text', status: 'failed', selected: false, error: '验收用文件错误' }
      ]
    }))
  } finally {
    app.close()
  }
}

let cdp

const evaluate = (expression) => cdp.evaluate(expression)
const send = (method, params) => cdp.send(method, params)
const waitFor = (expression, ms) => cdp.waitFor(expression, ms)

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

/*
 * 整页刷新并等界面回来。缩放（#13）与粘贴（#12）都要用：
 * 两者验的都是"库里的状态"，而界面不会自动感知 —— 必须整页重读。
 */
async function reloadPage() {
  await send('Page.reload')
  await waitFor(`document.querySelector('.rail') !== null`, 12000)
  await sleep(900)
}

function verifyThemeSettings() {
  return runThemeChecks({ ev: evaluate, send, sleep, check, waitFor })
}

function verifyThemeStartup() {
  return runThemeStartupChecks({ ev: evaluate, send, check, reload: reloadPage })
}

function checkConsole() {
  const { consoleErrors } = cdp
  check('控制台没有报错', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | ') || '无')
}

async function main(session) {
  cdp = session
  if (process.argv.includes('--fail-after-launch')) throw new Error('注入验收失败')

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
  const firstTheme = await evaluate(`document.documentElement.dataset.theme`)
  check('首次启动使用纸白', firstTheme === 'paper', firstTheme)
  await sleep(600)

  /* 从记忆栏的分支树选分支。 */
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

  if (THEME_ONLY) {
    await evaluate(`document.querySelector('.rail .nav-btn[title="设置"]')?.click()`)
    await waitFor(`document.querySelector('[data-test="cat-look"]')`)
    await verifyThemeSettings()
    await verifyThemeStartup()
    checkConsole()
    return
  }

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

  await evaluate(`document.querySelector('[data-test="editor-properties-toggle"]')?.click()`)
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
  if (!await evaluate(`Boolean(document.querySelector('.ed-meta .is-pill .trigger'))`)) {
    await evaluate(`document.querySelector('[data-test="editor-properties-toggle"]')?.click()`)
    await waitFor(`document.querySelector('.ed-meta .is-pill .trigger') !== null`, 4000)
  }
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

  /* 先把设置面板打开：分类、主题、字号、图标都在里面 */
  await evaluate(`document.querySelector('.rail .nav-btn[title="设置"]')?.click()`)
  check('设置面板里有字号 / 图标两个数字框', await waitFor(`document.querySelector('.num-combo .num') !== null`, 5000))

  /* 分类切换（#10）与主题（#3）单独成模块；两者都从设置面板里操作 */
  await runSettingsCategoryChecks({ ev: evaluate, sleep, check, waitFor })
  await verifyThemeSettings()
  await runButtonMaterialChecks({ ev: evaluate, check })

  /* 字号 / 图标可调（D-S14b-5/6，拆到 verify-s14b-uiscale.mjs） */
  await runUiScaleChecks({ ev: evaluate, sleep, check, waitFor, reload: reloadPage })

  /* ── 7. 分支块尺寸 ─────────────────────────────────── */
  await waitFor(`document.querySelectorAll('.card').length >= 1`)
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
  const bareFloat = await evaluate(BARE_BUTTONS_PROBE)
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

  /* 多标签（#8）：接着编辑器跑，不影响别的节 */
  const branchDraft = '[data-test="tab-new"]'
  const draftCreated = await waitFor(`Boolean(document.querySelector('${branchDraft} .dot'))`)
  check('浮层新建分支后为空编辑器保留待保存的目标', draftCreated === true)
  if (draftCreated) {
    await evaluate(`document.querySelector('${branchDraft} .tab-x')?.click()`)
    if (await waitFor(`Boolean(document.querySelector('[data-test="tab-discard-close"]'))`)) {
      await evaluate(`document.querySelector('[data-test="tab-discard-close"]')?.click()`)
    }
  }
  await runEditorTabChecks({ ev: evaluate, sleep, check, waitFor })

  /* 编辑区缩放（#13） */
  await runEditorZoomChecks({ ev: evaluate, sleep, check, waitFor, reload: reloadPage })

  /*
   * 粘贴图片（#12）放最后跑：它中途会整页刷新（不刷新界面感知不到库里刚写的正文），
   * 刷新会把"当前打开哪条条目、设置面板开没开"这些状态清掉 ——
   * 放在中间会把它后面的断言全搞坏（踩过一次）。
   */
  await runPasteImageChecks({
    ev: evaluate,
    sleep,
    check,
    waitFor,
    reload: async () => {
      await send('Page.reload')
      await waitFor(`document.querySelector('.rail') !== null`, 12000)
      await sleep(900)
    }
  })

  await verifyThemeStartup()

  /* ── 9. 控制台零错误 ───────────────────────────────── */
  checkConsole()
}

try {
  await withS14bElectron(ROOT, seed, main, check)
} catch (error) {
  console.log(`\n❌ 验收脚本自身出错：${error?.message ?? error}`)
  process.exitCode = 1
}

if (failures.length) {
  console.log(`\n❌ S14b 验收失败：${failures.length} 项`)
  for (const item of failures) console.log(`   · ${item}`)
  process.exitCode = 1
} else if (!process.exitCode) {
  console.log(`\n✅ ${THEME_ONLY ? 'S16 主题' : 'S14b'} 验收：${passed}/${passed} 项通过`)
}
