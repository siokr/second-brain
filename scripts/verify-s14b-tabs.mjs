/**
 * S14b 验收 · #8 编辑器多标签。
 *
 * 用户原话（两星）：「编辑模块可以像 VSCode 等编辑器一样，可以在上部选择多个预览'记忆'」。
 * 用户选了方案 C：每个标签各留一份内存草稿，关标签时提示。
 *
 * ## 这一节真正要守住的是"不丢数据"
 *
 * 标签能切换是最容易的部分。真正会翻车的是：
 * ① 切标签时，另一个标签里的未保存改动被冲掉（交换缓冲写错一处就会）
 * ② 关脏标签时**不提示**直接丢
 * ③ 保存后标签内容变空白（多标签之前的行为是"存完清空"，照搬会看着像东西没了）
 *
 * 依赖由调用方注入：ev / sleep / check / waitFor。
 */
export async function runEditorTabChecks({ ev, sleep, check, waitFor }) {
  const STATE = `(() => {
    const tabs = [...document.querySelectorAll('[data-test="tabbar"] .tab')]
    return {
      count: tabs.length,
      labels: tabs.map((t) => t.querySelector('.tab-label')?.textContent?.trim() ?? ''),
      dirty: tabs.filter((t) => t.querySelector('.dot')).length,
      active: tabs.findIndex((t) => t.classList.contains('on')),
      title: document.querySelector('.title-input')?.value ?? '',
      body: (document.querySelector('.body-input')?.value ?? '').slice(0, 12),
      asking: Boolean(document.querySelector('[data-test="tab-close-ask"]'))
    }
  })()`

  /*
   * 前置：找到一个至少两条条目的分支。
   *
   * 注意**每次点分支前都要重新展开树** —— 点分支会自动收起树（#9 的交互），
   * 不展开的话循环从第二次开始就点不到行。这一条已经坑过三次，别再省。
   */
  const EXPAND = `(() => {
    if (!document.querySelector('.side .tree .row')) document.querySelector('[data-test="tree-toggle"]')?.click()
  })()`

  await ev(EXPAND)
  await sleep(450)
  const names = await ev(`[...document.querySelectorAll('.side .tree .row .name')].map((el) => el.textContent.trim())`)

  let cards = false
  for (const name of names) {
    await ev(EXPAND)
    await sleep(350)
    const wanted = JSON.stringify(name)
    await ev(`(() => {
      const rows = [...document.querySelectorAll('.side .tree .row')]
      const hit = rows.find((r) => (r.querySelector('.name')?.textContent ?? '').trim() === ${wanted})
      hit?.click()
    })()`)
    await sleep(650)
    cards = (await ev(`document.querySelectorAll('.side .card').length`)) >= 2
    if (cards) break
  }
  check('分支里至少两条条目（多标签要有东西可开）', cards === true, `试了 ${names.length} 个分支`)

  /*
   * 打开两条不同条目 → 两个标签。
   *
   * 不预设"后点的那条一定是第 1 个标签"：前面几节可能已经开着其中一条，
   * 那样第二次点击是**激活已有标签**而不是新建。所以这里记录每次点击后
   * 实际激活的是哪个索引，后面的断言都用它，而不是硬编码 0 / 1。
   */
  await ev(`document.querySelectorAll('.side .card')[0]?.click()`)
  await sleep(650)
  const afterFirst = await ev(STATE)
  const firstBody = await ev(`(document.querySelector('.body-input')?.value ?? '').slice(0, 20)`)

  await ev(`document.querySelectorAll('.side .card')[1]?.click()`)
  await sleep(700)
  const two = await ev(STATE)
  const secondIndex = two?.active ?? -1

  check('开两条条目得到两个标签', two?.count === 2, `${two?.count} 个：${(two?.labels ?? []).join(' / ')}`)
  check(
    '第二次点开的是**另一条**（切换到了不同标签）',
    secondIndex !== afterFirst?.active && secondIndex >= 0,
    `第一次激活 #${afterFirst?.active}，第二次 #${secondIndex}`
  )

  /* 切回第一次点开的那条：正文要跟着换（不是只换高亮） */
  const firstIndex = afterFirst?.active ?? 0
  await ev(`document.querySelectorAll('[data-test="tabbar"] .tab')[${firstIndex}]?.click()`)
  await sleep(650)
  const back = await ev(STATE)
  check(
    '切标签时正文跟着换（不是只换高亮）',
    back?.body === String(firstBody).slice(0, 12),
    `${back?.body} vs ${String(firstBody).slice(0, 12)}`
  )

  /*
   * 核心：在标签 A 里改标题 → 切到 B → 切回 A，改动必须还在。
   * 这是"交换缓冲"最容易写错的地方（flush 少调一次就丢）。
   */
  const marker = `未保存-${Date.now() % 1000}`
  await ev(`(() => {
    const input = document.querySelector('.title-input')
    input.value = ${JSON.stringify(marker)}
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await sleep(400)
  const dirty = await ev(STATE)
  check('改了内容后标签出现脏标记', dirty?.dirty === 1, `${dirty?.dirty} 个脏`)
  check('标签名跟着标题走（不是停在旧名字）', dirty?.labels?.[firstIndex] === marker, dirty?.labels?.[firstIndex] ?? '')

  /* 切到**另一条**标签，再切回来：改动必须还在（交换缓冲最容易在这里丢数据） */
  await ev(`document.querySelectorAll('[data-test="tabbar"] .tab')[${firstIndex === 0 ? 1 : 0}]?.click()`)
  await sleep(600)
  await ev(`document.querySelectorAll('[data-test="tabbar"] .tab')[${firstIndex}]?.click()`)
  await sleep(600)
  const kept = await ev(STATE)
  check('切走再切回，未保存的改动还在', kept?.title === marker, kept?.title ?? '')
  check('切回来后激活的是原来那条', kept?.active === firstIndex, `active=${kept?.active}`)

  /* 点脏标签的 × → 出确认条，不直接关 */
  await ev(`document.querySelectorAll('[data-test="tabbar"] .tab')[${firstIndex}]?.querySelector('.tab-x')?.click()`)
  await sleep(400)
  const asked = await ev(STATE)
  check('关脏标签先问，不直接丢', asked?.asking === true && asked?.count === 2, `问=${asked?.asking} 标签=${asked?.count}`)

  /* 取消 → 标签和改动都还在 */
  await ev(`document.querySelector('[data-test="tab-cancel-close"]')?.click()`)
  await sleep(300)
  const cancelled = await ev(STATE)
  check('点「取消」后标签和改动都还在', cancelled?.count === 2 && cancelled?.title === marker, `${cancelled?.count} 个`)

  /* 保存后关闭 → 标题落库、标签消失 */
  await ev(`document.querySelectorAll('[data-test="tabbar"] .tab')[${firstIndex}]?.querySelector('.tab-x')?.click()`)
  await sleep(350)
  await ev(`document.querySelector('[data-test="tab-save-close"]')?.click()`)
  await sleep(1400)
  const closed = await ev(STATE)
  check('「保存后关闭」把标签关掉了', closed?.count === 1, `${closed?.count} 个`)
  const persisted = await ev(`(async () => {
    const roles = await window.bridge.listRoles()
    const branches = await window.bridge.listBranches(roles[0].id)
    const all = []
    for (const branch of branches) all.push(...(await window.bridge.listEntries(branch.id)))
    return all.map((item) => item.title)
  })()`)
  check('「保存后关闭」的改动真的落库了', (persisted ?? []).includes(marker), (persisted ?? []).slice(0, 3).join(' / '))

  /* 保存后标签不该变空白（多标签之前的行为是"存完清空"） */
  const afterSave = await ev(STATE)
  check(
    '保存后当前标签不是空白（不再"存完就清空"）',
    (afterSave?.title ?? '').length > 0,
    afterSave?.title || '空'
  )

  /* 新建 → 开新标签，不覆盖原来的 */
  await ev(`document.querySelector('[data-test="act-new"]')?.click()`)
  await sleep(500)
  const created = await ev(STATE)
  check('点「新建」开新标签而不是清空当前草稿', created?.count === 2, `${created?.count} 个`)
  check('新标签标题是空的（未命名）', created?.labels?.includes('未命名') === true, (created?.labels ?? []).join(' / '))

  /* 干净标签直接关，不该弹确认 */
  await ev(`(() => {
    const tabs = [...document.querySelectorAll('[data-test="tabbar"] .tab')]
    const blank = tabs[1]
    blank?.querySelector('.tab-x')?.click()
  })()`)
  await sleep(400)
  const silent = await ev(STATE)
  check('关干净标签不弹确认（直接关）', silent?.asking === false && silent?.count === 1, `问=${silent?.asking} 标签=${silent?.count}`)
}
