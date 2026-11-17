/**
 * 主题状态的单例（#3）。
 *
 * 和 useUiScale 一样是模块级状态：设置面板是唯一入口，但主题要在启动时
 * 立刻生效（不能等用户打开设置）。所以这个模块**在被 import 的瞬间**
 * 就把本次主题写进 documentElement，避免先画出旧配色。
 */
import { ref, watch } from 'vue'
import { applyTheme, isStoredThemeKey, normalizeThemeKey, THEME_KEY } from '../lib/themes'
import { readString, writeEnum } from '../lib/storage'

const storedTheme = readString(THEME_KEY)
const theme = ref(normalizeThemeKey(storedTheme))

/* 启动时先应用一次，避免首帧闪默认色 */
applyTheme(theme.value)
if (isStoredThemeKey(storedTheme) && storedTheme !== theme.value) {
  writeEnum(THEME_KEY, theme.value)
}

watch(theme, (value) => {
  applyTheme(value)
  writeEnum(THEME_KEY, value)
})

export function useTheme() {
  function setTheme(key: string): void {
    theme.value = normalizeThemeKey(key)
  }

  return { theme, setTheme }
}
