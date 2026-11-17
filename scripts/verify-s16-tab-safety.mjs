import { writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const q = JSON.stringify
const select = (selector) => `document.querySelector(${q(selector)})`
const test = (name) => select(`[data-test="${name}"]`)
const byText = (selector, label) =>
  `[...document.querySelectorAll(${q(selector)})].find(el => el.textContent.trim() === ${q(label)})`
const draft = `document.querySelector('[data-test="tab-new"]')`
const field = select('#f-game')
const role = select('.role-pill[title="同时属于：work"]')
const picker = test('branch-picker')
const combo = (label) => select(`[role="combobox"][aria-label="${label}"]`)

export async function verifyTabSafety({
  evaluate, send, ready, click, fill, state, check, openCard, tab, card,
  source, target, other, deleteTitle, pendingTitle, holdDelete, deletePending, releaseDelete, screenshotPath
}) {
  async function menuAction(label) {
    await click(test('editor-menu'))
    await click(byText('[role="menuitem"]', label))
  }

  async function pickOption(label, value) {
    await click(combo(label))
    await click(byText('[role="option"] .label', value))
  }

  async function closeTab(expression) {
    await click(`${expression}?.querySelector('.tab-x')`)
    if (await evaluate(`Boolean(${test('tab-close-ask')})`)) await click(test('tab-discard-close'))
  }

  const body = select('.body-input')
  const expectedDraft = '以后只垫 60。\n\n草稿：攒够下一次保底再抽。'
  const firstTab = select('[data-test="tabbar"] .tab')
  while (await evaluate(`Boolean(${firstTab})`)) await closeTab(firstTab)

  for (const [label, value] of [['模板', '无'], ['密级', '公开']]) {
    await pickOption(label, value)
    const unchanged = await state()
    check(`空编辑器重复选择当前${label}不创建标签`, unchanged.tabs === 0 && !unchanged.dirty, q(unchanged))
    if (unchanged.tabs > 0) await closeTab(firstTab)
  }

  const cases = [
    {
      label: '角色',
      change: () => click(role),
      current: `${role}?.classList.contains('on')`
    },
    {
      label: '分支',
      change: async () => {
        await click(picker)
        await click(byText('.float-tree .row .name', target))
      },
      current: `${picker}?.textContent.trim() === ${q(target)}`
    },
    {
      label: '密级',
      change: () => pickOption('密级', '可展示'),
      current: `${combo('密级')}?.textContent.trim() === '可展示'`
    },
    {
      label: '模板',
      change: () => pickOption('模板', '抽卡记录'),
      current: `${combo('模板')}?.textContent.trim() === '抽卡记录'`
    }
  ]
  for (const { label, change, current } of cases) {
    await change()
    const immediate = await state()
    check(`空编辑器仅改${label}立即创建脏标签`, immediate.tabs === 1 && immediate.dirty &&
      immediate.active === '未命名' && immediate.crumb === source && await evaluate(current), q(immediate))
    if (label === '模板') await fill(field, '仅编辑模板字段的草稿')
    await openCard(other)
    if (await evaluate(`Boolean(${draft})`)) {
      await click(draft)
      check(`打开条目后保留${label}草稿`, await evaluate(current) && (await state()).dirty)
      if (label === '模板') {
        check('打开条目后保留模板字段', await evaluate(`${field}?.value === '仅编辑模板字段的草稿'`))
      }
      await closeTab(draft)
    } else {
      check(`打开条目后保留${label}草稿`, false)
      if (label === '模板') check('打开条目后保留模板字段', false)
    }
    await closeTab(tab(other))
  }

  async function startPair(title) {
    await openCard(other)
    await fill(body, expectedDraft)
    await openCard(title)
  }

  async function checkReturned(label) {
    const actual = await state()
    check(label, actual.tabs === 1 && actual.active === other && actual.body === expectedDraft && actual.dirty, q(actual))
    return actual.active === other
  }

  await startPair(deleteTitle)
  await menuAction('取消编辑')
  await checkReturned('取消干净 B 仅关闭 B，保留 A 草稿')

  await startPair(deleteTitle)
  await fill(body, 'B 尚未保存的改动')
  await menuAction('取消编辑')
  const ask = test('tab-close-ask')
  const asked = await evaluate(`Boolean(${ask}?.textContent.includes(${q(deleteTitle)}))`)
  check('取消脏 B 显示现有三选项确认', asked && await evaluate(`${ask}?.querySelectorAll('button').length === 3`))
  if (asked) {
    await click(test('tab-cancel-close'))
    const kept = await state()
    check('关闭确认点取消后保留 B 草稿', kept.tabs === 2 && kept.active === deleteTitle && kept.body === 'B 尚未保存的改动' && kept.dirty, q(kept))
    await menuAction('取消编辑')
    await click(test('tab-discard-close'))
    await checkReturned('放弃 B 后仅关闭 B，保留 A 草稿')
  }

  await startPair(deleteTitle)
  await menuAction('删除条目')
  await ready(`!${card(deleteTitle)}`)
  await checkReturned('删除激活的 B 仅移除 B，保留 A 草稿')

  await startPair(pendingTitle)
  holdDelete()
  try {
    await menuAction('删除条目')
    for (let attempt = 0; attempt < 80 && !deletePending(); attempt += 1) await delay(50)
    if (!deletePending()) throw new Error('等待删除 IPC 超时')
    await click(tab(other))
  } finally {
    releaseDelete()
  }
  await ready(`!${card(pendingTitle)}`)
  const preserved = await checkReturned('删除请求返回时 B 已非激活，只移除 B，保留 A 草稿')
  if (preserved && screenshotPath) {
    const result = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: false })
    const png = Buffer.from(result.result.data, 'base64')
    if (png.length > 100 * 1024) throw new Error(`截图超限（${png.length} 字节）`)
    writeFileSync(screenshotPath, png)
    console.log(`实拍 docs/assets/s16-tabs-safe.png（${png.length} 字节）`)
  }
}
