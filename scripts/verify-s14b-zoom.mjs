/**
 * S14b 验收 · #13 编辑区缩放。
 *
 * 用户原话（一星）：「放大缩小编辑模块内容的功能（编辑模块内的样式拓展）」。
 *
 * ## 这一节要证明的**不是**"字号能变大"
 *
 * 字号能变大是最容易的部分；真正容易错的是**只放大该放大的**：
 * 侧栏、工具栏、标题必须纹丝不动。否则就变成"整页缩放"——
 * 那是设置里的「字号」已经在做的事，两个功能重叠且效果更差。
 *
 * 依赖由调用方注入：ev / sleep / check / waitFor / reload。
 */
export async function runEditorZoomChecks({ ev, sleep, check, waitFor, reload }) {
  const MEASURE = `(() => {
    const body = document.querySelector('.body-input')
    const fs = (el) => (el ? parseFloat(getComputedStyle(el).fontSize) : null)
    const rail = document.querySelector('.rail')
    return {
      label: document.querySelector('[data-test="zoom-reset"]')?.innerText?.trim() ?? '',
      body: fs(body),
      title: fs(document.querySelector('.title-input')),
      crumb: fs(document.querySelector('.side .crumbs')),
      railWidth: rail ? Math.round(rail.getBoundingClientRect().width) : null
    }
  })()`

  /*
   * 前置：找到一条真的能打开的条目。
   *
   * 两个坑叠在一起：
   * ① 前面几节可能把分支切走，而种子里只有部分分支有条目；
   * ② **点分支会自动收起树**（#9 的交互），所以点一次之后 rows 就空了 ——
   *    每次都必须在点之前重新展开，否则循环从第二次开始就点不到东西。
   */
  const expandTree = `(() => {
    if (!document.querySelector('.side .tree .row')) {
      document.querySelector('[data-test="tree-toggle"]')?.click()
    }
  })()`

  await ev(expandTree)
  await sleep(500)
  const names = await ev(`[...document.querySelectorAll('.side .tree .row .name')].map((el) => el.textContent.trim())`)

  let hasEntry = false
  for (const name of names) {
    /* 每次都要先展开：点分支会收起树，不重新展开第二次就点不到 */
    await ev(expandTree)
    await sleep(350)
    const wanted = JSON.stringify(name)
    await ev(`(() => {
      const rows = [...document.querySelectorAll('.side .tree .row')]
      const hit = rows.find((r) => (r.querySelector('.name')?.textContent ?? '').trim() === ${wanted})
      hit?.click()
    })()`)
    await sleep(650)
    hasEntry = await waitFor(`document.querySelectorAll('.side .card').length >= 1`, 2500)
    if (hasEntry) break
  }
  if (hasEntry) {
    await ev(`document.querySelector('.side .card')?.click()`)
    await sleep(600)
  }
  check('打开了一条条目（缩放需要正文区）', hasEntry === true, `试了 ${names.length} 个分支`)

  const base = await ev(MEASURE)
  check('默认倍率是 100%', base?.label === '100%', base?.label ?? '缺失')

  /* Ctrl + 滚轮向上 3 次：正文变大，其它不变 */
  for (let i = 0; i < 3; i += 1) {
    await ev(`(() => {
      document.querySelector('.body-input')?.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })
      )
    })()`)
    await sleep(150)
  }
  const zoomed = await ev(MEASURE)

  check('Ctrl+滚轮能把正文放大', (zoomed?.body ?? 0) > (base?.body ?? 0) * 1.2, `${base?.body} → ${zoomed?.body}`)
  check('倍率标签跟着变', zoomed?.label === '130%', zoomed?.label ?? '')
  check(
    '只放大正文，标题不动',
    Math.abs((zoomed?.title ?? 0) - (base?.title ?? 0)) < 0.1,
    `${base?.title} → ${zoomed?.title}`
  )
  check(
    '只放大正文，侧栏不动',
    zoomed?.railWidth === base?.railWidth,
    `侧栏 ${base?.railWidth} → ${zoomed?.railWidth}`
  )

  /* 上限：连续放大应当停在 200% */
  for (let i = 0; i < 14; i += 1) {
    await ev(`(() => {
      document.querySelector('.body-input')?.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })
      )
    })()`)
    await sleep(50)
  }
  const maxed = await ev(MEASURE)
  check('放大有上限（200%）', maxed?.label === '200%', maxed?.label ?? '')

  /* 点按钮复位 */
  await ev(`document.querySelector('[data-test="zoom-reset"]')?.click()`)
  await sleep(300)
  const reset = await ev(MEASURE)
  check('点倍率按钮复位到 100%', reset?.label === '100%', reset?.label ?? '')
  check(
    '复位后正文回到原字号',
    Math.abs((reset?.body ?? 0) - (base?.body ?? 0)) < 0.1,
    `${reset?.body} vs ${base?.body}`
  )

  /* 下限：连续缩小应当停在 80% */
  for (let i = 0; i < 14; i += 1) {
    await ev(`(() => {
      document.querySelector('.body-input')?.dispatchEvent(
        new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, bubbles: true, cancelable: true })
      )
    })()`)
    await sleep(50)
  }
  const mined = await ev(MEASURE)
  check('缩小有下限（80%）', mined?.label === '80%', mined?.label ?? '')

  /* 不带 Ctrl 的滚轮不该触发缩放（那是正常滚动） */
  await ev(`document.querySelector('[data-test="zoom-reset"]')?.click()`)
  await sleep(200)
  await ev(`(() => {
    document.querySelector('.body-input')?.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    )
  })()`)
  await sleep(200)
  const plainWheel = await ev(MEASURE)
  check('不按 Ctrl 时滚轮不缩放（正常滚动不受影响）', plainWheel?.label === '100%', plainWheel?.label ?? '')

  /* 持久化：调到 140% 后刷新，应当还是 140% */
  for (let i = 0; i < 4; i += 1) {
    await ev(`(() => {
      document.querySelector('.body-input')?.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })
      )
    })()`)
    await sleep(100)
  }
  const beforeReload = await ev(MEASURE)
  await reload()
  await sleep(900)
  await ev(`(() => {
    const toggle = document.querySelector('[data-test="tree-toggle"]')
    if (toggle && !document.querySelector('.side .tree .row')) toggle.click()
  })()`)
  await sleep(400)
  await ev(`(() => { const rows = [...document.querySelectorAll('.side .tree .row')]; rows[0]?.click() })()`)
  await sleep(500)
  await ev(`document.querySelector('.side .card')?.click()`)
  await sleep(700)
  const afterReload = await ev(MEASURE)
  check(
    '刷新后倍率还在（落 localStorage）',
    afterReload?.label === beforeReload?.label,
    `${beforeReload?.label} → ${afterReload?.label}`
  )

  /* 收尾：复位，避免影响后面的断言 */
  await ev(`document.querySelector('[data-test="zoom-reset"]')?.click()`)
  await sleep(200)
}
