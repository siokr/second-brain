import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const file = join(root, 'renderer/src/components/BackupPanel.vue')
const original = readFileSync(file, 'utf8')
const cases = [
  ['丢弃本次备份路径', 'file: result.file', 'file: null'],
  ['重新打开时不显示路径', 'v-if="backup.list[0]" class="backup-location"', 'v-if="false" class="backup-location"']
]
const run = (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', shell: cmd === 'npm.cmd' })

try {
  for (const [name, before, after] of cases) {
    assert.ok(original.includes(before), `${name} 变异点存在`)
    writeFileSync(file, original.replace(before, after))
    const build = run('npm.cmd', ['run', 'build'])
    assert.equal(build.status, 0, `${name} 变异构建失败：${build.stdout}\n${build.stderr}`)
    const red = run(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/verify-s22f-backup-path.mjs', '--no-screenshot'])
    assert.notEqual(red.status, 0, `${name} 必须使 Electron 验收变红`)
    assert.match(red.stdout + red.stderr, /AssertionError/, `${name} 应被行为断言拦截`)
    console.log(`PASS mutation: ${name} -> red`)
  }
} finally { writeFileSync(file, original) }
const build = run('npm.cmd', ['run', 'build'])
assert.equal(build.status, 0, `恢复原实现构建失败：${build.stdout}\n${build.stderr}`)
const green = run(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/verify-s22f-backup-path.mjs', '--no-screenshot'])
assert.equal(green.status, 0, `恢复原实现后必须变绿：${green.stdout}\n${green.stderr}`)
console.log('PASS s22f backup path mutation: 2/2 red, restored green')
