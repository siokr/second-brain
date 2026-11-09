/**
 * S14b 验收 · 按钮材质不漏。
 *
 * `.ctl-btn` 提供底色，组件类只给尺寸。漏写 ctl-btn 的按钮会变成
 * 一个"看不见的框"（宽度还在、底色没了）。
 *
 * 这类漏网真实发生过两次：
 * ① tidy 时我改三个图标按钮里的两个，第三个因为 class 里多了个 `accent` 没被替换到；
 * ② 右上角的 `.segbtn` / `.head-btn` 是另一套类名，一直没被改。
 *
 * 所以这里不看"有没有 ctl-btn 这个字符串"，而是**量实际渲染色**：
 * 工具类按钮的背景不能是透明的。
 *
 * 依赖由调用方注入：ev / check。
 */
export const BARE_BUTTONS_PROBE = `(() => {
  const picked = document.querySelectorAll('.icon-btn, .segbtn, .head-btn, .sbtn, .mini')
  return [...picked]
    .filter((el) => {
      const bg = getComputedStyle(el).backgroundColor
      return bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent'
    })
    .map((el) => el.className)
})()`

export async function runButtonMaterialChecks({ ev, check }) {
  const bare = await ev(BARE_BUTTONS_PROBE)
  check('按钮没有漏掉材质（.ctl-btn 齐全）', bare.length === 0, bare.join(' / ') || '无')
}
