import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const file = resolve(ROOT, 'renderer/src/components/EntryList.vue')
const from = '@container entry-list (max-width: 260px)'
const to = '@container entry-list (max-width: 0px)'
const expected = '列表中宽仅保留文字新建且它是唯一主按钮'

function verify() {
  const build = spawnSync('npm run build', { cwd: ROOT, encoding: 'utf8', shell: true })
  if (build.status !== 0) return { ok: false, output: `${build.stdout ?? ''}${build.stderr ?? ''}${build.error ?? ''}` }
  const result = spawnSync(process.execPath, ['scripts/verify-s17-controls.mjs', '--case', 'responsive-actions'], { cwd: ROOT, encoding: 'utf8' })
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` }
}

const original = readFileSync(file, 'utf8')
if (!original.includes(from)) throw new Error('找不到 S17 容器查询变异点')
let failed = false
try {
  writeFileSync(file, original.replace(from, to), 'utf8')
  const mutated = verify()
  const caught = !mutated.ok && mutated.output.includes(`✗ ${expected}`)
  console.log(`${caught ? '✓' : '✗'} 容器查询失效时中宽仍显示三按钮`)
  if (!caught) {
    console.log(mutated.output.slice(-1200))
    failed = true
  }
} finally {
  writeFileSync(file, original, 'utf8')
}

const restored = verify()
if (!restored.ok) {
  console.log(restored.output.slice(-2000))
  failed = true
}
console.log(`${failed ? '❌' : '✅'} S17 控件变异：1 条${failed ? '未被可靠捕获' : '如期变红，源码恢复后回绿'}`)
if (failed) process.exitCode = 1
