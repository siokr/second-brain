/**
 * 配色方案（#3 主题色）。
 *
 * ## 为什么不是"每个主题写一整套变量"
 *
 * 全仓有 20 多个颜色变量（bg / panel / line / text / muted / accent / ctl-* / menu-* …）。
 * 如果每套主题都把 20 多个值抄一遍，加一个主题就是抄 20 行、错一处就出现
 * "面板色和控件色不搭"。所以每个主题**只定义 4 个基础色**，
 * 其余全部由 `color-mix()` 从基础色推导 —— 加新主题只需要 4 个值。
 *
 * 这四个是：
 *   base    页面底色
 *   surface 面板底色（比 base 亮一档，靠它分层）
 *   ink     正文颜色
 *   accent  强调色
 *
 * ## 为什么用 color-mix 而不是写死
 *
 * `color-mix(in srgb, var(--surface) 8%, var(--ink))` 的意思是
 * "把面板色往文字色方向提 8%"——换任何主题都自动成立，
 * 不会出现"换了深色主题后边框还是旧的浅灰"。
 * Electron 45 的 Chromium 156 支持 color-mix。
 *
 * 纸白为默认，中性暗色可选。旧主题继续识别，用于迁移本地设置。
 */
export type ThemeKey = 'paper' | 'neutral-dark'
export type LegacyThemeKey = 'warm' | 'cool' | 'forest'
type StoredThemeKey = ThemeKey | LegacyThemeKey

interface ThemeDef<Key extends StoredThemeKey> {
  key: Key
  label: string
  /** 在设置里显示的三个色块（纯展示用，取 base/surface/accent） */
  swatch: { base: string; surface: string; accent: string }
  /** 写进 :root 的变量 */
  vars: Record<string, string>
}

/**
 * 每个主题共用的推导规则：基础色 → 全量变量。
 *
 * ## 控件亮度是这里最容易搞砸的一件事
 *
 * C 卡片感的设计是"控件靠底色比面板亮一档来区分"。在深色主题里
 * `--ctl-bg` 只要比 panel 亮一点点就够 —— 如果按 18% 往 ink（接近白）混，
 * 正文框会变成一块比页面亮 4 倍的灰板，看着很脏（实测：页面 0.06、
 * 控件 0.24，差了 4 倍）。
 *
 * 所以混入比例要**分深/亮两种方向**：
 * - 深色主题：往 ink 混 **8%**（很轻，只够"看得出是控件"）
 * - 亮色主题：往 ink 混 **6%**（往深了压，亮色主题里控件要比面板暗）
 *
 * 另外 `--line` / `--line-strong` 同理，深色里 22%/35% 太亮，
 * 收到 12%/22%，边框才像"分界"而不是"高光"。
 */
function derive(base: string, surface: string, ink: string, accent: string, scheme: 'dark' | 'light') {
  /* 深色主题往亮处混一点，亮色主题往暗处混一点，比例都不大 */
  const ctlMix = scheme === 'dark' ? 8 : 6
  const ctlHoverMix = scheme === 'dark' ? 14 : 10
  const lineMix = scheme === 'dark' ? 12 : 10
  const lineStrongMix = scheme === 'dark' ? 22 : 18
  /*
   * 正文框（.body-input）在亮色主题里需要**额外**压暗，否则白底叠白底、
   * 编辑区边界整个消失。深色主题不需要，那边已经够区分了。
   */
  const ctlBoxMix = scheme === 'dark' ? ctlMix : 10
  const dimMix = scheme === 'dark' ? 55 : 63
  const statusMix = scheme === 'dark' ? 82 : 52
  const bannerMix = scheme === 'dark' ? 72 : 45
  const bannerBase = scheme === 'dark' ? base : surface

  return {
    '--theme-base': base,
    '--bg': base,
    '--panel': surface,
    /* 面板再亮一档：侧栏头、工具条这类"贴在面板上的条" */
    '--panel-2': `color-mix(in srgb, ${surface} 94%, ${ink} 6%)`,
    '--line': `color-mix(in srgb, ${surface} ${100 - lineMix}%, ${ink} ${lineMix}%)`,
    '--line-strong': `color-mix(in srgb, ${surface} ${100 - lineStrongMix}%, ${ink} ${lineStrongMix}%)`,
    '--text': ink,
    '--muted': `color-mix(in srgb, ${ink} 65%, ${base} 35%)`,
    '--dim': `color-mix(in srgb, ${ink} ${dimMix}%, ${base})`,
    '--accent': accent,
    '--accent-hover': `color-mix(in srgb, ${accent} 88%, ${ink})`,
    '--on-accent': scheme === 'dark' ? base : surface,
    '--accent-faint': `color-mix(in srgb, ${accent} 12%, transparent)`,
    '--accent-soft': `color-mix(in srgb, ${accent} 20%, transparent)`,
    '--accent-ring': `color-mix(in srgb, ${accent} 35%, transparent)`,
    '--accent-line': `color-mix(in srgb, ${accent} 50%, transparent)`,

    /* 控件层（C 卡片感）：只比面板轻一点，不能变成灰板 */
    '--ctl-bg': `color-mix(in srgb, ${surface} ${100 - ctlMix}%, ${ink} ${ctlMix}%)`,
    '--ctl-bg-hover': `color-mix(in srgb, ${surface} ${100 - ctlHoverMix}%, ${ink} ${ctlHoverMix}%)`,
    '--ctl-bg-focus': `color-mix(in srgb, ${surface} ${100 - ctlMix - 2}%, ${ink} ${ctlMix + 2}%)`,
    '--ctl-line': 'transparent',
    /* 编辑区/大块文本域用这个：比普通控件再沉一点，亮色主题下才看得出边界 */
    '--ctl-box': `color-mix(in srgb, ${surface} ${100 - ctlBoxMix}%, ${ink} ${ctlBoxMix}%)`,
    '--ctl-line-focus': `color-mix(in srgb, ${accent} 50%, transparent)`,
    '--ctl-fg': ink,
    '--ctl-fg-dim': `color-mix(in srgb, ${ink} 62%, ${base} 38%)`,

    /* 浮动菜单：要比面板明显浮起来，所以再亮一档 */
    '--menu-bg': `color-mix(in srgb, ${surface} ${100 - ctlMix - 6}%, ${ink} ${ctlMix + 6}%)`,
    '--menu-line': `color-mix(in srgb, ${surface} ${100 - lineStrongMix}%, ${ink} ${lineStrongMix}%)`,
    '--opt-hover': `color-mix(in srgb, ${surface} ${100 - ctlHoverMix - 6}%, ${ink} ${ctlHoverMix + 6}%)`,
    /* 选中项底色 */
    '--opt-on-bg': `color-mix(in srgb, ${accent} 14%, transparent)`,

    /* 语义色：跟主题走一遍色相，否则深色主题里会显得脏 */
    '--ok': `color-mix(in srgb, #6fbf8f ${statusMix}%, ${ink})`,
    '--warn': `color-mix(in srgb, #d98c5f ${statusMix}%, ${ink})`,
    '--danger': `color-mix(in srgb, #d97a7a ${statusMix}%, ${ink})`,

    /*
     * 提示条（告示 / 警告 / 危险）的底色、描边、文字。
     * 这些也在主题里推导，否则亮色主题下会冒出几块深色斑。
     * 亮色主题里"底色"要往白处混（浅），深色主题里往黑处混（暗）。
     */
    '--warn-bg': `color-mix(in srgb, ${bannerBase} 82%, #d98c5f)`,
    '--warn-line': 'color-mix(in srgb, #d98c5f 55%, ' + ink + ' 45%)',
    '--warn-fg': `color-mix(in srgb, #d98c5f ${bannerMix}%, ${ink})`,
    '--danger-bg': `color-mix(in srgb, ${bannerBase} 82%, #d97a7a)`,
    '--danger-line': 'color-mix(in srgb, #d97a7a 55%, ' + ink + ' 45%)',
    '--danger-fg': `color-mix(in srgb, #d97a7a ${bannerMix}%, ${ink})`,

    'color-scheme': scheme
  }
}

function defineTheme<Key extends StoredThemeKey>(
  key: Key, label: string, base: string, surface: string, ink: string, accent: string, scheme: 'dark' | 'light'
): ThemeDef<Key> {
  return { key, label, swatch: { base, surface, accent }, vars: derive(base, surface, ink, accent, scheme) }
}

export const VISIBLE_THEMES: readonly ThemeDef<ThemeKey>[] = [
  defineTheme('paper', '纸白', '#f2f3f5', '#fbfbfc', '#20242a', '#506780', 'light'),
  defineTheme('neutral-dark', '中性暗色', '#111318', '#181b21', '#e4e7eb', '#8298b0', 'dark')
]

// 保留旧主题定义与键。应用前统一迁移为纸白。
const LEGACY_THEMES: readonly ThemeDef<LegacyThemeKey>[] = [
  defineTheme('warm', '暖金', '#0e1013', '#14171c', '#e7e9ee', '#d8a657', 'dark'),
  defineTheme('cool', '冷蓝', '#0c1017', '#121821', '#e4ecf7', '#63a4e8', 'dark'),
  defineTheme('forest', '墨绿', '#0d1210', '#131a17', '#e6efe9', '#7fbf9a', 'dark')
]

export const THEME_KEY = 'second-brain:theme'
export const THEME_DEFAULT: ThemeKey = 'paper'

function isThemeKey(value: unknown): value is ThemeKey {
  return VISIBLE_THEMES.some(theme => theme.key === value)
}

export function isStoredThemeKey(value: unknown): value is StoredThemeKey {
  return isThemeKey(value) || LEGACY_THEMES.some(theme => theme.key === value)
}

export function normalizeThemeKey(value: unknown): ThemeKey {
  return isThemeKey(value) ? value : THEME_DEFAULT
}

/** 把一个主题的所有变量写到 documentElement 上 */
export function applyTheme(key: ThemeKey): void {
  const theme = VISIBLE_THEMES.find(item => item.key === key) ?? VISIBLE_THEMES[0]
  const root = document.documentElement
  for (const [name, value] of Object.entries(theme.vars)) {
    root.style.setProperty(name, value)
  }
  root.dataset.theme = theme.key
}
