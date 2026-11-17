import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { connectToChildElectron, sleep, stopElectron } from './electron-ui-cdp.mjs'
import { removeWorkspace, withControlsCleanup } from './s16-controls-cleanup.mjs'

const require = createRequire(import.meta.url)
const exited = child => !child?.pid || child.exitCode !== null || child.signalCode !== null

async function waitForEndpoint(userData, child) {
  const file = join(userData, 'DevToolsActivePort')
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (exited(child)) throw new Error(`Electron 在调试端口开启前退出（${child.exitCode ?? child.signalCode}）`)
    try {
      const [rawPort, browserPath] = (await readFile(file, 'utf8')).split(/\r?\n/)
      const port = Number(rawPort)
      if (Number.isInteger(port) && port > 0 && port <= 65535 && /^\/devtools\/browser\/[\w-]+$/.test(browserPath)) {
        return { port, browserPath, pid: child.pid }
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EBUSY') throw error
    }
    await sleep(100)
  }
  throw new Error('等不到本轮 Electron 写入动态调试端口')
}

export async function withElectronFixture({ root, label, app = root, seed, env, acceptDialog, onCleanup }, verify) {
  const tmp = resolve(root, 'tmp')
  mkdirSync(tmp, { recursive: true })
  const workspace = mkdtempSync(join(tmp, `verify-${label}-`))
  const userData = join(workspace, 'userData')
  const paths = { workspace, userData }
  let child
  let cdp
  let logs = ''
  const collect = (chunk) => { logs = (logs + chunk).slice(-12000) }
  try {
    await withControlsCleanup(async () => {
      mkdirSync(userData)
      const seeded = await seed?.(paths)
      const settings = { ...process.env, ...env?.(paths), SECOND_BRAIN_USER_DATA: userData, SECOND_BRAIN_DISABLE_GPU: '1' }
      delete settings.ELECTRON_RUN_AS_NODE
      delete settings.NODE_OPTIONS
      child = spawn(require('electron'), [
        app, `--user-data-dir=${userData}`, '--remote-debugging-port=0', '--no-sandbox', '--disable-gpu',
        '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'
      ], {
        cwd: root,
        env: settings,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      child.stdout.on('data', collect)
      child.stderr.on('data', collect)
      await once(child, 'spawn')
      const endpoint = await waitForEndpoint(userData, child)
      cdp = await connectToChildElectron(endpoint, { acceptDialog })
      await verify(cdp, { ...paths, endpoint, seeded })
    }, [
      () => cdp?.close(),
      () => stopElectron(child),
      () => {
        if (!exited(child)) throw new Error(`Electron 尚未退出，保留验收目录 ${workspace}`)
        removeWorkspace(tmp, workspace)
      },
      () => onCleanup?.({ ...paths, exited: exited(child) })
    ])
  } catch (error) {
    if (logs.trim()) console.error(`Electron ${label}（PID ${child?.pid}）输出：\n${logs.trimEnd()}`)
    throw error
  }
}
