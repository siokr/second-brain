/**
 * 主题状态的单例（#3）。
 *
 * 和 useUiScale 一样是模块级状态：设置面板是唯一入口，但主题要在启动时
 * 立刻生效（不能等用户打开设置）。所以这个模块**在被 import 的瞬间**
 * 就把上次选的主题写进 documentElement，避免"先闪一下默认金色再变成蓝色"。
 */
import { ref, watch } from 'vue'
import { applyTheme, isThemeKey, THEME_DEFAULT, THEME_KEY, type ThemeKey } from '../lib/themes'
import { readEnum, writeEnum } from '../lib/storage'

const theme = ref<ThemeKey>(readEnum<ThemeKey>(THEME_KEY, ['warm', 'cool', 'forest', 'paper'], THEME_DEFAULT))

/* 启动时先应用一次，避免首帧闪默认色 */
applyTheme(theme.value)

watch(theme, (value) => {
  applyTheme(value)
  writeEnum(THEME_KEY, value)
})

export function useTheme() {
  function setTheme(key: string): void {
    theme.value = isThemeKey(key) ? key : THEME_DEFAULT
  }

  return { theme, setTheme }
}
