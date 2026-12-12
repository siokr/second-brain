import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const cases = [
  ['跨窗口复用选择令牌', 'if (!selection || selection.ownerId !== ownerId)', 'if (!selection || false)'],
  ['接受过期选择令牌', 'if (selection.expiresAt < now)', 'if (false && selection.expiresAt < now)'],
  ['跳过外层包头校验', 'const header = validateRestoreHeader(inspected)', 'const header = (inspected as { header: RestoreHeaderView }).header'],
  ['读取超大备份包', 'size > MAX_RESTORE_PACKAGE_BYTES', 'false'],
  ['允许覆盖现有目标', 'if (existsSync(target)) throw new Error', 'if (false && existsSync(target)) throw new Error'],
  ['允许路径分隔符', "name.includes('/') || name.includes('\\\\')", 'false'],
  ['密码不统一去空格', 'const password = input.password.trim()', 'const password = input.password'],
  ['无完成标记也报成功', 'if (!existsSync(result.completionMarkerPath))', 'if (false && !existsSync(result.completionMarkerPath))'],
  ['目录选择拒绝未处理', "error.value = cause instanceof Error ? cause.message : '无法选择恢复位置。'", 'throw cause'],
  ['界面不声明不覆盖', '不会覆盖当前记忆库', '不会影响当前内容']
]
const files = ['main/backup/restore-ui.ts', 'renderer/src/components/RestoreBackupPanel.vue']
const originals = new Map(files.map(file => [file, readFileSync(file, 'utf8')]))
function verify() {
  try {
    execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { stdio: 'pipe' })
    execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s22b-restore-entry.js'], { stdio: 'pipe' })
    return true
  } catch { return false }
}
try {
  for (const [name, from, to] of cases) {
    const file = files.find(item => readFileSync(item, 'utf8').includes(from))
    assert.ok(file, `${name}: mutation target missing`)
    const before = readFileSync(file, 'utf8')
    writeFileSync(file, before.replace(from, to), 'utf8')
    const passed = verify()
    writeFileSync(file, before, 'utf8')
    assert.equal(passed, false, `${name}: mutation should fail verification`)
  }
} finally {
  for (const [file, body] of originals) writeFileSync(file, body, 'utf8')
}
assert.equal(verify(), true, 'restored source should pass verification')
console.log(`✅ S22B 变异证明通过：${cases.length} 个缺陷均先红后绿`)
