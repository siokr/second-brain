import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))

const results = await Promise.allSettled(['实例甲', '实例乙'].map(name => run(process.execPath, [
  '--disable-warning=ExperimentalWarning', 'scripts/verify-s16-state.mjs', `--fixture-probe=${name}`
], { cwd: root, timeout: 30000 })))
for (const result of results) {
  const { stdout, stderr } = result.status === 'fulfilled' ? result.value : result.reason
  if (stdout) process.stdout.write(stdout)
  if (stderr) process.stderr.write(stderr)
}
const passed = results.filter(result => result.status === 'fulfilled').length
console.log(`${passed === results.length ? '✓' : '✗'} 并行 Electron 实例各自连接自己的窗口：${passed}/${results.length}`)
if (passed !== results.length) process.exitCode = 1
