/** 将被修复的主题行为逐一放回去，验证对应断言。 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const variants = [
  {
    file: 'renderer/src/lib/themes.ts',
    from: "export const THEME_DEFAULT: ThemeKey = 'paper'",
    to: "export const THEME_DEFAULT: ThemeKey = 'neutral-dark'",
    ui: '首次启动使用纸白'
  },
  {
    file: 'renderer/src/styles/base.css',
    from: '.btn-primary:hover:not(:disabled) {\n  background: var(--accent-hover);',
    to: '.btn-primary:hover:not(:disabled) {\n  background: #e3b768;',
    guard: '渲染不使用旧暖金强调色',
    ui: 'neutral-dark 主按钮悬停使用主题悬停色'
  },
  {
    file: 'renderer/src/composables/useTheme.ts',
    from: 'if (isStoredThemeKey(storedTheme) && storedTheme !== theme.value) {',
    to: 'if (false && isStoredThemeKey(storedTheme) && storedTheme !== theme.value) {',
    ui: '旧偏好 warm 首次应用即为纸白并写回一次'
  },
  {
    file: 'renderer/src/components/SettingsPanel.vue',
    from: 'v-for="item in VISIBLE_THEMES"',
    to: 'v-for="item in [...VISIBLE_THEMES, { ...VISIBLE_THEMES[0], key: \'warm\', label: \'暖金\' }]"',
    ui: '设置只提供纸白和中性暗色'
  },
  {
    file: 'renderer/src/components/EntryList.vue',
    from: 'color: color-mix(in srgb, var(--role-accent, var(--text)) 40%, var(--text));',
    to: 'color: var(--role-accent, var(--text));',
    ui: 'paper 当前分支名保留角色色且对比度至少 4.5:1'
  },
  {
    file: 'renderer/src/components/GraphPanel.vue',
    from: '.node:hover > rect {\n  fill: var(--ctl-bg-hover);',
    to: '.node:hover > rect {\n  fill: #1e242c;',
    ui: 'paper 关系图悬停普通节点标签和条目数对比度至少 4.5:1'
  },
  {
    file: 'renderer/src/components/ImportModal.vue',
    from: '.error {\n  margin: 0;\n  font-size: var(--fs-sm);\n  color: var(--danger);',
    to: '.error {\n  margin: 0;\n  font-size: var(--fs-sm);\n  color: #f0b3b3;',
    ui: 'paper 导入错误文字对比度至少 4.5:1'
  },
  {
    file: 'scripts/verify-theme-colors.mjs',
    from: '    if (context.fillStyle !== parsed) return null',
    to: '',
    ui: '无效 CSS 色明确返回 invalid，不能沿用前一个颜色'
  },
  {
    file: 'scripts/verify-theme-colors.mjs',
    from: '  if (!validColor(foreground) || foreground.length !== 4 || !opaque(background)) return null',
    to: '',
    ui: '色彩合成拒绝缺失通道和非有限值'
  },
  {
    file: 'scripts/verify-theme-colors.mjs',
    from: '  if (!Number.isFinite(dark) || !Number.isFinite(light)) return 0',
    to: '',
    ui: '对比度拒绝缺失通道和非有限值'
  },
  {
    file: 'main/index.ts',
    from: "backgroundColor: '#f2f3f5'",
    to: "backgroundColor: '#d8a657'",
    guard: '渲染不使用旧暖金强调色'
  },
  {
    file: 'renderer/index.html',
    from: '<body>',
    to: '<body style="background: #e3b768">',
    guard: '渲染不使用旧暖金强调色'
  }
]

function build() {
  execFileSync(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build'], { cwd: root })
}

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 90000 })
  if (result.error) throw result.error
  return { status: result.status, output: result.stdout + result.stderr }
}

function failsOnAssertion(file, label) {
  const result = run(file)
  const assertion = result.output.split(/\r?\n/).find(line => line.startsWith(`✗ ${label}`))
  if (result.status === 1 && assertion && !result.output.includes('验收脚本自身出错')) {
    console.log(assertion)
    return true
  }
  console.log(`未捕获变异「${label}」\n${result.output}`)
  return false
}

const guard = ['scripts/check-layout-guards.mjs']
const ui = ['scripts/verify-s14b-ui.mjs', '--theme-only']
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd: root })
let caught = 0
try {
  for (const variant of variants) {
    const file = new URL(`../${variant.file}`, import.meta.url)
    const original = readFileSync(file, 'utf8')
    const newline = original.includes('\r\n') ? '\r\n' : '\n'
    const from = variant.from.replaceAll('\n', newline)
    const to = variant.to.replaceAll('\n', newline)
    if (original.split(from).length !== 2) throw new Error(`变异点必须唯一：${variant.file}`)
    try {
      writeFileSync(file, original.replace(from, to))
      console.log(`\n变异 ${variant.file}`)
      const guardCaught = !variant.guard || failsOnAssertion(guard, variant.guard)
      if (variant.ui) build()
      const uiCaught = !variant.ui || failsOnAssertion(ui, variant.ui)
      if (guardCaught && uiCaught) caught += 1
    } finally {
      writeFileSync(file, original)
    }
  }
} finally {
  build()
}

const restoredGuard = run(guard)
const restoredUI = run(ui)
const failedFixture = run([...ui, '--fail-after-launch'])
const cleanedAfterFailure = failedFixture.status === 1 &&
  failedFixture.output.includes('✓ Electron 已退出且临时验收目录已清理') &&
  failedFixture.output.includes('验收脚本自身出错：注入验收失败')
console.log(restoredGuard.output.trimEnd())
console.log(restoredUI.output.trimEnd())
console.log(failedFixture.output.trimEnd())
console.log(`S16 主题变异：${caught}/${variants.length} 条如期变红，恢复后退出码 ${restoredGuard.status}/${restoredUI.status}`)
if (caught !== variants.length || restoredGuard.status !== 0 || restoredUI.status !== 0 || !cleanedAfterFailure) process.exitCode = 1
