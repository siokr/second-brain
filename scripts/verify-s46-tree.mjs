/**
 * S4.6 布局验收 · 第 2 节：记忆栏持续显示分支树与条目列表（S16）。
 *
 * 依赖由调用方注入：ev / sleep / check。
 */
export async function runTreeLayoutChecks({ ev, sleep, check }) {
  const initial = await ev(`(() => {
    const rect = selector => {
      const box = document.querySelector(selector)?.getBoundingClientRect()
      return box ? { width: box.width, height: box.height, top: box.top } : null
    }
    return {
      treeRows: document.querySelectorAll('.side .tree .row .name').length,
      tree: rect('.side [data-test="mem-tree"]'),
      list: rect('.side .list-part'),
      split: rect('.side [data-test="mem-split"]'),
      side: rect('.side')
    }
  })()`)
  check('记忆栏一打开即可浏览分支与条目', initial.treeRows >= 4 && initial.tree?.height > 0 && initial.list?.height > 0, `${initial.treeRows} 行`)
  check(
    '分支树与侧栏同宽',
    Boolean(initial.tree && initial.side && Math.abs(initial.tree.width - initial.side.width) <= 1),
    `${initial.tree?.width} / ${initial.side?.width}`
  )
  check('树与列表之间有可拖的分界', initial.split?.height > 0 && initial.split.top < initial.list?.top)

  /* D36：点分支后树保持展开。 */
  await ev(`(() => {
    const rows = [...document.querySelectorAll('.side .tree .row')]
    rows.find((r) => (r.querySelector('.name')?.textContent ?? '').includes('抽卡'))?.click()
  })()`)
  await sleep(600)

  const afterPick = await ev(`(() => ({
    treeRows: document.querySelectorAll('.side .tree .row .name').length,
    cur: document.querySelector('.side .crumbs .cur')?.textContent?.trim() ?? ''
  }))()`)
  check('点分支后保持展开', afterPick.treeRows > 0 && afterPick.treeRows === initial.treeRows, `${afterPick.treeRows} 行`)
  check('点分支后停在选中的那个分支', afterPick.cur === '抽卡', afterPick.cur)
}
