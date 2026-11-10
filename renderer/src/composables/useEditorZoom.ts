/**
 * 编辑区缩放（#13）。
 *
 * ## 和"字号"设置的区别（用户提过两条，别搞混）
 *
 * - **字号**（设置 → 外观）：改 `html` 基准，**整个界面**一起变。
 * - **编辑区缩放**（这里）：只放大正文/预览的内容，侧栏、工具栏、按钮不动。
 *
 * 为什么两者都要：字号调大会把侧栏挤扁，而很多人只想"写的时候字大一点"。
 *
 * ## 为什么用 CSS 变量而不是 rem
 *
 * 正文的 `font-size` 已经是 `var(--fs-md)`（相对 rem）。如果再乘一次 rem，
 * 会和字号设置叠成"字号 × 字号"，用户分不清哪个起作用。
 * 所以这里乘一个**独立系数**，写成 `calc(var(--fs-md) * var(--editor-zoom))`，
 * 两者互不干扰、也能同时生效。
 */
import { computed, ref, watch } from 'vue'
import { readNumber, writeNumber } from '../lib/storage'

const ZOOM_KEY = 'second-brain:editor-zoom'
export const ZOOM_MIN = 0.8
export const ZOOM_MAX = 2
export const ZOOM_STEP = 0.1
export const ZOOM_DEFAULT = 1

/** 乘法求值，存的是 0.8~2.0；显示成百分比 */
const zoom = ref(readNumber(ZOOM_KEY, 100, ZOOM_MIN * 100, ZOOM_MAX * 100) / 100)

watch(zoom, (value) => {
  writeNumber(ZOOM_KEY, Math.round(value * 100))
})

export function useEditorZoom() {
  const percent = computed(() => Math.round(zoom.value * 100))

  function setZoom(next: number): void {
    /* 按 0.1 对齐，避免出现 1.0333333 这种值 */
    const rounded = Math.round(next * 10) / 10
    zoom.value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, rounded))
  }

  function zoomIn(): void {
    setZoom(zoom.value + ZOOM_STEP)
  }

  function zoomOut(): void {
    setZoom(zoom.value - ZOOM_STEP)
  }

  function reset(): void {
    zoom.value = ZOOM_DEFAULT
  }

  /**
   * Ctrl + 滚轮缩放。
   *
   * 必须 `preventDefault`：不拦住的话浏览器会缩放整个页面（WebContents zoom），
   * 那会把侧栏一起放掉 —— 正是"字号"已经在做的事，重复且更糟。
   */
  function onWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    if (event.deltaY < 0) zoomIn()
    else if (event.deltaY > 0) zoomOut()
  }

  return { zoom, percent, setZoom, zoomIn, zoomOut, reset, onWheel }
}
