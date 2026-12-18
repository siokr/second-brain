import { createRequire } from 'node:module'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { withElectronFixture } from './electron-ui-fixture.mjs'

/*
 * S23D 统计界面的真实 Electron 界面验收（只碰 tmp 里的隔离库与 userData）。
 *
 * 入口只负责串起四轮独立 Electron 进程（详见 scripts/fixtures/s23d-stats-ui-*.cjs）：
 *   main   3 条敏感：锁定 → 解锁 → 纸白全页 → 中性暗色 → 760px 窄窗 → 再锁定
 *   one    仅 1 条敏感：锁定态 DOM/画布须与 main 的锁定态哈希一致（不能推算隐藏数量）
 *   empty  从未设密码的空库：还没有条目 / 无 canvas
 *   only   锁定时只有敏感条目：当前没有可见条目 + 隐藏提示 / 无 canvas
 * 期望数字由 scripts/fixtures/s23d-stats-seed.cjs 顶部的人工核对表给出（独立于被测实现）。
 * 证据图写 docs/assets/s23d-stats-*.jpg，每张都必须 <= 102400 字节。
 * 本脚本不碰真实 记忆库/ 或真实 userData；withElectronFixture 每轮用 mkdtemp 隔离并清理。
 */
const require = createRequire(import.meta.url)
const kit = require('./fixtures/s23d-stats-ui-kit.cjs')
const { runMain } = require('./fixtures/s23d-stats-ui-main.cjs')
const { runExtra } = require('./fixtures/s23d-stats-ui-extra.cjs')
const { state, ok, eq, ASSETS, MAX_SHOT, J } = kit
const SHOTS = ['s23d-stats-locked.jpg', 's23d-stats-paper.jpg', 's23d-stats-dark.jpg', 's23d-stats-narrow.jpg', 's23d-stats-empty.jpg', 's23d-stats-locked-empty.jpg']
const startedAt = Date.now()

await runMain(withElectronFixture)
await runExtra(withElectronFixture)

eq(Object.keys(state.shots).sort(), [...SHOTS].sort(), 'ALL_SIX_SCREENSHOTS_CAPTURED')
for (const name of SHOTS) {
  const size = statSync(join(ASSETS, name)).size
  ok(size > 0 && size <= MAX_SHOT, `ASSET_${name}_SIZE: ${size}`)
}
const locked = state.lockedRef
console.log('PASS s23d stats UI', J({
  checks: state.checks,
  screenshots: state.shots,
  lockedVisible: { total: locked.total, roles: locked.roleItems, branches: locked.branchItems, months: locked.monthRows },
  lockedCopy: { headNote: locked.headNote, monthNote: locked.monthNote },
  elapsedMs: Date.now() - startedAt,
  consoleErrors: 0
}, null, 1))
