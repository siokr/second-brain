/**
 * S14b 验收 · #6 操作按钮显形。
 *
 * 拆出来的理由：这一节验的是"入口是不是看得见、点了有没有反应"，
 * 而主脚本其余部分验的是"控件长什么样、字号变不变"。排查方式不同：
 * 前者要逐个点、看弹窗开没开，后者量 getComputedStyle。
 *
 * 依赖由调用方注入：ev / sleep / check / waitFor。
 */
export async function runActionButtonChecks({ ev, sleep, check, waitFor }) {
  /*
   * 用户原话：「一键导入功能改在更重要更明显的位置……（ai 提取也不明显）」。
   * 之前是三个 icon-only 按钮，只能靠 tooltip 分辨。所以这里不只验按钮存在，
   * 而是验：①它上面有可读文字 ②宽度够（不是挤成一个图标）③点它真的打开对的弹窗。
   */
  const actions = await ev(`(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { text: el.innerText.trim(), w: Math.round(r.width), h: Math.round(r.height) }
    }
    return {
      import: pick('[data-test="act-import"]'),
      ai: pick('[data-test="act-ai"]'),
      new: pick('[data-test="act-new"]')
    }
  })()`)

  check('工具条上「导入」按钮有文字', actions.import?.text === '导入', actions.import?.text ?? '缺失')
  check('工具条上「AI 提取」按钮有文字', actions.ai?.text === 'AI 提取', actions.ai?.text ?? '缺失')
  check('工具条上「新建」按钮有文字', actions.new?.text === '新建', actions.new?.text ?? '缺失')
  check(
    '三个按钮都够宽（不是挤成图标）',
    (actions.import?.w ?? 0) >= 60 && (actions.ai?.w ?? 0) >= 60 && (actions.new?.w ?? 0) >= 60,
    `${actions.import?.w} / ${actions.ai?.w} / ${actions.new?.w}`
  )

  /* 点「导入」要真的打开导入弹窗。两个弹窗共用 .overlay/.modal，靠标题区分 */
  await ev(`document.querySelector('[data-test="act-import"]')?.click()`)
  const importOpen = await waitFor(
    `(() => { const m = document.querySelector('.modal'); return m && /导入/.test(m.textContent) })()`,
    5000
  )
  check('点「导入」打开导入弹窗', importOpen === true)
  await ev(`document.querySelector('.overlay .x')?.click()`)
  await sleep(300)

  /* 点「AI 提取」要真的打开 AI 弹窗 */
  await ev(`document.querySelector('[data-test="act-ai"]')?.click()`)
  const aiOpen = await waitFor(
    `(() => { const m = document.querySelector('.modal'); return m && /AI 提取/.test(m.textContent) })()`,
    5000
  )
  check('点「AI 提取」打开 AI 弹窗', aiOpen === true)
  await ev(`document.querySelector('.overlay .x')?.click()`)
  await sleep(300)
}
