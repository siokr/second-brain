/**
 * 界面缩放：字号与左栏图标大小（S14b · 用户 Q5/Q9）。
 *
 * ## 两个独立的值，不是"界面大小"
 *
 * 用户明确要求分开：「字号」影响阅读密度，「左栏图标」影响点击便捷度。
 * 合并成一个滑杆后就没法"字小一点但图标大一点"。
 *
 * ## 字号是"基准 px"，不是档位
 *
 * 用户原话：「调节字号直接改为下拉兼输入的形式调节单位px」。
 * 所以这里存的是**一个像素值**，写进 `--ui-font`，而 `html { font-size: var(--ui-font) }`，
 * 全仓文字都用 rem 跟着它走。改一个数 = 整套界面按比例缩放。
 *
 * ## 为什么必须夹取
 *
 * 字号 4px 会让界面完全没法用，40px 会把布局撑爆。夹到 [10, 20]：
 * 再小看不清，再大 280px 的侧栏放不下"抽卡记录"这种四字分支名。
 */
import { ref, watch } from 'vue'
import { clamp } from '../lib/number'
import { readNumber, writeNumber } from '../lib/storage'

const FONT_KEY = 'second-brain:ui-font'
const ICON_KEY = 'second-brain:icon-size'

export const FONT_MIN = 10
export const FONT_MAX = 20
export const FONT_DEFAULT = 13
export const FONT_PRESETS = [11, 12, 13, 14, 15, 16]

export const ICON_MIN = 12
export const ICON_MAX = 28
export const ICON_DEFAULT = 17
export const ICON_PRESETS = [14, 16, 17, 18, 20, 22]

const fontPx = ref(readNumber(FONT_KEY, FONT_DEFAULT, FONT_MIN, FONT_MAX))
const iconPx = ref(readNumber(ICON_KEY, ICON_DEFAULT, ICON_MIN, ICON_MAX))

function apply(): void {
  const root = document.documentElement
  root.style.setProperty('--ui-font', `${fontPx.value}px`)
  root.style.setProperty('--icon-size', `${iconPx.value}px`)
  root.style.setProperty('--nav-collapsed-w', `${Math.max(48, iconPx.value + 36)}px`)
  root.style.setProperty('--nav-row-h', `${Math.max(36, iconPx.value + 22)}px`)
  root.style.setProperty('--nav-expanded-w', `${Math.max(152, iconPx.value + 136)}px`)
}

/* 启动时立刻应用一次，避免"先按默认渲染再跳一下" */
if (typeof document !== 'undefined') apply()

watch(fontPx, (value) => {
  apply()
  writeNumber(FONT_KEY, value)
})

watch(iconPx, (value) => {
  apply()
  writeNumber(ICON_KEY, value)
})

export function useUiScale() {
  function setFont(value: number): void {
    fontPx.value = clamp(value, FONT_MIN, FONT_MAX)
  }

  function setIcon(value: number): void {
    iconPx.value = clamp(value, ICON_MIN, ICON_MAX)
  }

  function reset(): void {
    fontPx.value = FONT_DEFAULT
    iconPx.value = ICON_DEFAULT
  }

  return { fontPx, iconPx, setFont, setIcon, reset }
}
