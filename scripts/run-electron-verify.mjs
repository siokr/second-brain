/**
 * 跨平台地「在真实 Electron 里」跑验收脚本。
 *
 * 为什么需要这一层，而不是直接在 package.json 里写 `electron xxx.cjs`：
 *
 * 1. **本机全局设了 `ELECTRON_RUN_AS_NODE=1`**。带着它启动 `electron.exe`，
 *    Electron 会退化成纯 Node，`require('electron')` 拿到的是路径字符串而不是
 *    `app`，脚本第一行就 `Cannot read properties of undefined`。
 *    D26 记过这个坑；`env -u` 在 Windows 的 npm 里不可用，所以在这里删。
 *
 * 2. **Electron 会往 stdout 吐 GPU/沙箱的噪声**，直接混进验收输出里会让人
 *    分不清哪行是断言。这里原样转发，交由调用方 grep。
 *
 * 用法：node scripts/run-electron-verify.mjs [脚本路径]
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const target = process.argv[2] ?? 'scripts/verify-s81-electron.cjs'
const script = resolve(ROOT, target)

if (!existsSync(script)) {
  console.error(`找不到要运行的 Electron 脚本：${script}`)
  process.exit(1)
}

/** Electron 可执行文件：优先用项目依赖里的那份，与运行时版本一致 */
const candidates = [
  join(ROOT, 'node_modules/electron/dist/electron.exe'),
  join(ROOT, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
  join(ROOT, 'node_modules/electron/dist/electron')
]
const bin = candidates.find((p) => existsSync(p))
if (!bin) {
  console.error('找不到 electron 可执行文件。先跑 npm install。')
  process.exit(1)
}

/* 关键：删掉 ELECTRON_RUN_AS_NODE，否则 electron 会变成纯 Node（D26） */
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(bin, [script], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })

let stdout = ''
let stderr = ''
child.stdout.on('data', (d) => {
  stdout += d
  process.stdout.write(d)
})
child.stderr.on('data', (d) => {
  stderr += d
})

child.on('close', (code) => {
  if (code !== 0) {
    process.stderr.write(stderr)
    console.error(`\nElectron 验收脚本退出码 ${code}`)
    process.exit(code ?? 1)
  }
  // Electron 有时会带非零退出但断言全过（窗口销毁时序），以输出里的结论为准
  if (/✅/.test(stdout)) process.exit(0)
  process.stderr.write(stderr)
  console.error('\nElectron 验收脚本没有输出成功结论')
  process.exit(1)
})
