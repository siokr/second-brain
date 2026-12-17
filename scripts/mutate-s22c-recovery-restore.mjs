import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const cases = [
  ['跳过包钥匙槽限制', "if (!claimed.preview.header.keySlots.includes(input.key.kind))", 'if (false && !claimed.preview.header.keySlots.includes(input.key.kind))'],
  ['恢复码不做格式校验', "parseRecoveryCode(value).words.join(' ')", "value.split(/\\s+/).join(' ')"],
  ['恢复码错误回显原文', "throw new Error('恢复码格式或校验不正确，请逐词核对原稿。')", 'throw new Error(`恢复码格式不正确：${value}`)'],
  ['错误恢复码也创建目标', "const key = normalizeRestoreKey(input.key)", "const key = input.key.kind === 'recovery' ? { kind: 'password', password: '不会用于本次恢复 2026' } as const : normalizeRestoreKey(input.key)"],
  ['界面不按钥匙槽显示', "preview.header.keySlots.includes('recovery')", 'true'],
  ['仅恢复码包仍默认密码', "keyKind.value = picked.header.keySlots.includes('password') ? 'password' : 'recovery'", "keyKind.value = 'password'"],
  ['执行后不清空凭据', 'finally {\n    clearCredentials()', 'finally {\n    // credential retained'],
  ['渲染层复制词数规则', "const credentialReady = computed(() => keyKind.value === 'password' ? password.value.trim().length >= 8 : recoveryText.value.trim().length > 0)", "const credentialReady = computed(() => keyKind.value === 'password' ? password.value.trim().length >= 8 : recoveryText.value.trim().split(/\\s+/).length === 12)"]
]
const files = ['main/backup/restore-ui.ts', 'renderer/src/components/RestoreBackupPanel.vue']
const originals = new Map(files.map(file => [file, readFileSync(file, 'utf8')]))
function verify() {
  try {
    execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { stdio: 'pipe' })
    execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s22c-recovery-restore.js'], { stdio: 'pipe' })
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
console.log(`✅ S22C 变异证明通过：${cases.length} 个缺陷均先红后绿`)
