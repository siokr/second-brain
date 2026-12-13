import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const file = join(root, 'renderer/src/components/RestoreBackupPanel.vue')
const original = readFileSync(file, 'utf8')
const cases = [
  ['预览数量失真', 'preview.header.attachmentCount }} 个', '0 }} 个'],
  ['认证结果数量失真', 'result.attachmentCount }} 个', '0 }} 个'],
  ['零附件说明缺失', '旧包或无附件的包显示 0 个。', ''],
  ['零附件目录说明缺失', '0 个附件，无附件目录。', ''],
  ['失败行动提示缺失', '`${outcome.message} ${outcome.hint}`', '`${outcome.message}`'],
  ['长路径强制单行', '.confirm .mono,.success .mono{overflow-wrap:anywhere}', '.confirm .mono,.success .mono{white-space:nowrap}']
]

try {
  for (const [name, before, after] of cases) {
    assert.ok(original.includes(before), `${name} 变异点存在`)
    writeFileSync(file, original.replace(before, after))
    const build = spawnSync('npm.cmd', ['run', 'build'], { cwd: root, encoding: 'utf8', shell: true })
    assert.equal(build.status, 0, `${name} 变异构建成功：${build.stdout}\n${build.stderr}`)
    const verify = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/verify-s22d2-restore-ui.mjs'], { cwd: root, encoding: 'utf8' })
    assert.notEqual(verify.status, 0, `${name} 必须使真实 Electron 验收变红`)
    assert.match(verify.stderr + verify.stdout, /AssertionError/, `${name} 应被行为断言拦截`)
    console.log(`PASS mutation: ${name} -> red`)
  }
} finally {
  writeFileSync(file, original)
}
const build = spawnSync('npm.cmd', ['run', 'build'], { cwd: root, encoding: 'utf8', shell: true })
assert.equal(build.status, 0, `恢复原实现构建成功：${build.stdout}\n${build.stderr}`)
const verify = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/verify-s22d2-restore-ui.mjs'], { cwd: root, encoding: 'utf8' })
assert.equal(verify.status, 0, `恢复后必须变绿：${verify.stdout}\n${verify.stderr}`)
const mainFile = join(root, 'main/backup/restore-ui.ts')
const mainOriginal = readFileSync(mainFile, 'utf8')
const message = '请检查原备份包是否完整，或在源设备修复缺失、损坏或超限的附件后重新备份'
assert.ok(mainOriginal.includes(message))
try {
  writeFileSync(mainFile, mainOriginal.replace(message, '请稍后重试'))
  const compile = spawnSync('npx.cmd', ['tsc', '-p', 'tsconfig.verify.json'], { cwd: root, encoding: 'utf8', shell: true })
  assert.equal(compile.status, 0, `提示变异编译成功：${compile.stdout}\n${compile.stderr}`)
  const red = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s22d1-attachment-backup.js'], { cwd: root, encoding: 'utf8' })
  assert.notEqual(red.status, 0, '附件失败提示退化必须变红')
  console.log('PASS mutation: 附件失败提示退化 -> red')
} finally {
  writeFileSync(mainFile, mainOriginal)
}
const green = spawnSync('npm.cmd', ['run', 'verify:s22d1:attachments'], { cwd: root, encoding: 'utf8', shell: true })
assert.equal(green.status, 0, `恢复后附件断言必须变绿：${green.stdout}\n${green.stderr}`)
console.log('PASS s22d2 mutation: 7/7 red, restored green')
