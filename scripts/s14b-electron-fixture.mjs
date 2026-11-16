import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { connectToElectron, sleep, stopElectron } from './electron-ui-cdp.mjs'
import { removeWorkspace, withControlsCleanup as runWithCleanup } from './s16-controls-cleanup.mjs'

async function waitForPort(userData, child) {
  const portFile = join(userData, 'DevToolsActivePort')
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Electron 在调试端口开启前退出')
    try {
      const port = Number((await readFile(portFile, 'utf8')).split(/\r?\n/)[0])
      if (Number.isInteger(port) && port > 0 && port <= 65535) return port
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EBUSY') throw error
    }
    await sleep(100)
  }
  throw new Error('等不到 Electron 写入调试端口')
}

export async function withS14bElectron(root, seed, verify, check) {
  const tmp = join(root, 'tmp')
  mkdirSync(tmp, { recursive: true })
  const workspace = mkdtempSync(join(tmp, 'verify-s14b-'))
  const userData = join(workspace, 'userData')
  let cdp
  let child
  const exited = () => !child?.pid || child.exitCode !== null || child.signalCode !== null
  try {
    await runWithCleanup(async () => {
      mkdirSync(userData)
      seed(userData)
      const env = { ...process.env, SECOND_BRAIN_USER_DATA: userData, SECOND_BRAIN_DISABLE_GPU: '1' }
      delete env.ELECTRON_RUN_AS_NODE
      const electron = join(root, 'node_modules/electron/dist/electron.exe')
      child = spawn(electron, [root, `--user-data-dir=${userData}`, '--remote-debugging-port=0', '--no-sandbox', '--disable-gpu'], {
        cwd: root,
        env,
        stdio: 'ignore'
      })
      await once(child, 'spawn')
      cdp = await connectToElectron(await waitForPort(userData, child))
      await verify(cdp)
    }, [
      () => cdp?.close(),
      () => stopElectron(child),
      () => {
        if (!exited()) throw new Error('Electron 尚未退出，无法清理验收目录')
        removeWorkspace(tmp, workspace)
      }
    ])
  } finally {
    check('Electron 已退出且临时验收目录已清理', exited() && !existsSync(workspace))
  }
}
