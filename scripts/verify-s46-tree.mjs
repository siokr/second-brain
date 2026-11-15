/**
 * S4.6 布局验收 · 第 2 节：分支树折叠在记忆栏里（#9 合并后）。
 *
 * 为什么拆出来：这一节是「点开 / 选分支 / 手动收起」的一串交互，
 * 而 s46 主脚本的其余部分都是静态几何量测（谁占多宽）。两者的排查方式不同 ——
 * 几何红了要去对宽度，这节红了要一步步点。
 *
 * 依赖由调用方注入：ev / sleep / check。
 */
export async function runTreeFoldChecks({ ev, sleep, check }) {
  const collapsed = await ev(`(() => ({
    toggle: Boolean(document.querySelector('.side [data-test="tree-toggle"]')),
    treeRows: document.querySelectorAll('.side .tree .row').length
  }))()`)
  check('记忆栏顶部有「展开分支树」的开关', collapsed.toggle === true)
  check('默认折叠（列表占满高度）', collapsed.treeRows === 0, `${collapsed.treeRows} 行`)

  await ev(`document.querySelector('.side [data-test="tree-toggle"]')?.click()`)
  await sleep(320)

  const opened = await ev(`(() => {
    const R = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { w: Math.round(b.width) } }
    return {
      treeRows: document.querySelectorAll('.side .tree .row').length,
      tree: R('.side [data-test="mem-tree"]'),
      split: Boolean(document.querySelector('.side [data-test="mem-split"]')),
      side: R('.side')
    }
  })()`)
  check('展开后渲染出分支行', opened.treeRows >= 4, `${opened.treeRows} 行`)
  check(
    '展开后树与侧栏同宽（不再写死 240px）',
    Math.abs((opened.tree?.w ?? 0) - (opened.side?.w ?? 0)) <= 1,
    `${opened.tree?.w} / ${opened.side?.w}`
  )
  check('树与列表之间有可拖的分界', opened.split === true)

  /* D36：点分支后树保持展开。 */
  await ev(`(() => {
    const rows = [...document.querySelectorAll('.side .tree .row')]
    rows.find((r) => (r.querySelector('.name')?.textContent ?? '').includes('抽卡'))?.click()
  })()`)
  await sleep(600)

  const afterPick = await ev(`(() => ({
    treeRows: document.querySelectorAll('.side .tree .row').length,
    cur: document.querySelector('.side .crumbs .cur')?.textContent?.trim() ?? ''
  }))()`)
  check('点分支后保持展开', afterPick.treeRows === opened.treeRows, `${afterPick.treeRows} 行`)
  check('点分支后停在选中的那个分支', afterPick.cur === '抽卡', afterPick.cur)

  await ev(`document.querySelector('.side [data-test="tree-toggle"]')?.click()`)
  await sleep(320)
  const closed = await ev(`!document.querySelector('.side [data-test="mem-tree"]')`)
  check('手动收起分支树', closed === true)
}
