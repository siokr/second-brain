/**
 * S14b 验收 · 按钮材质不漏。
 *
 * 测量实际渲染色。旧控件继续使用共用底色，分段选择由容器和选中项承载底色，
 * 编辑器工具使用低强调色，展开或按下时显示底色。
 *
 * 依赖由调用方注入：ev / check。
 */
export const BARE_BUTTONS_PROBE = `(() => {
  const picked = document.querySelectorAll('.icon-btn, .sbtn, .mini, .ed-head .zoom-btn, .ed-head .segmented, .ed-head .segmented [aria-pressed="true"]')
  return [...picked]
    .filter((el) => {
      const bg = getComputedStyle(el).backgroundColor
      return bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent'
    })
    .map((el) => el.className)
})()`

export async function runButtonMaterialChecks({ ev, check }) {
  const bare = await ev(BARE_BUTTONS_PROBE)
  check('按钮与分段组共用材质', bare.length === 0, bare.join(' / ') || '无')
  const tools = await ev(`[...document.querySelectorAll('.ed-head button.tool-button')].map(button => {
    const active = ['aria-expanded', 'aria-pressed'].some(state => button.getAttribute(state) === 'true')
    const style = getComputedStyle(button)
    return button.classList.contains('btn-ghost') && (style.backgroundColor !== 'rgba(0, 0, 0, 0)') === active
  })`)
  check('编辑器工具底色随展开或按下状态显隐', tools.length === 3 && tools.every(Boolean))
}
