import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const prototypeUrl = new URL('./prototypes/s17-force-graph.mjs', import.meta.url)
const prototypePath = process.env.S17_GRAPH_PROTOTYPE ?? fileURLToPath(prototypeUrl)
const electronPath = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))

if (!existsSync(prototypePath)) {
  throw new Error('missing prototype result: scripts/prototypes/s17-force-graph.mjs does not exist')
}

function terminateTree(child) {
  return new Promise((resolve) => {
    if (!child.pid || child.exitCode !== null) return resolve()
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      killer.once('close', resolve)
      killer.once('error', resolve)
    } else {
      try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      child.once('close', resolve)
      setTimeout(resolve, 1000)
    }
  })
}

async function runProbe(mode, { timeoutMs = 25000, simulateHang = false } = {}) {
  const outputDirectory = await mkdtemp(join(tmpdir(), 's17-graph-result-'))
  const resultPath = join(outputDirectory, 'result.json')
  const profilePath = join(outputDirectory, 'profile')
  try {
    await writeFile(join(outputDirectory, 'main.cjs'), `import(${JSON.stringify(pathToFileURL(prototypePath).href)}).catch((error) => { console.error(error); process.exit(1) })`, 'utf8')
    await writeFile(join(outputDirectory, 'package.json'), JSON.stringify({
      name: 's17-graph-probe-fixture',
      private: true,
      main: 'main.cjs',
    }), 'utf8')
    return await new Promise((resolve, reject) => {
    const args = [outputDirectory, '--no-sandbox', '--disable-background-timer-throttling', `--probe-mode=${mode}`, `--result-file=${resultPath}`, `--profile-path=${profilePath}`]
    if (simulateHang) args.push('--simulate-hang=1')
    const child = spawn(electronPath, args, {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, SECOND_BRAIN_GRAPH_PROBE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    let timedOut = false
    const timer = setTimeout(async () => {
      timedOut = true
      await terminateTree(child)
      reject(new Error(`CHECK_TIMEOUT: Electron probe ${mode} exceeded ${timeoutMs}ms and process tree was terminated`))
    }, timeoutMs)
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (timedOut) return
      readFile(resultPath, 'utf8').then((json) => resolve({ code, stderr, result: JSON.parse(json) }), () => {
        reject(new Error(`probe ${mode} produced no result (exit ${code})\n${stdout}\n${stderr}`))
      })
    })
    })
  } finally {
    await rm(outputDirectory, { recursive: true, force: true })
  }
}

const normal = await runProbe('normal')
const fallback = await runProbe('forced-fallback')
const timeoutStarted = Date.now()
await assert.rejects(runProbe('simulated-hang', { timeoutMs: 1000, simulateHang: true }),
  /CHECK_TIMEOUT: Electron probe simulated-hang exceeded 1000ms and process tree was terminated/)
assert.ok(Date.now() - timeoutStarted < 5000, 'CHECK_TIMEOUT: hang cleanup must finish within 5 seconds')

assert.equal(fallback.result.webgl, false, 'CHECK_FALLBACK: forced unavailable path must not create WebGL')
assert.equal(fallback.result.contextLostHandled, true, 'CHECK_FALLBACK: capability fallback handler must run')
assert.equal(fallback.result.fallback, 'webgl-unavailable', 'CHECK_FALLBACK: unavailable context must be diagnosed')

if (!normal.result.webgl) {
  console.error('BLOCKED: real WebGL is unavailable; forced fallback passed but cannot substitute for the normal path')
  console.error(JSON.stringify({ normal: normal.result, fallback: fallback.result }, null, 2))
  process.exitCode = 2
} else {
  assert.equal(normal.code, 0, normal.stderr)
  assert.equal(normal.result.nodeCount, 100, 'CHECK_NODE_COUNT: scene must contain 100 nodes')
  assert.equal(normal.result.edgeCount, 180, 'CHECK_EDGE_COUNT: scene must contain 180 edges')
  assert.ok(normal.result.renderedPixels > 0, 'scene must render non-background pixels')
  assert.equal(normal.result.pickedNode, 'node-0', 'CHECK_DRAG: pointerdown raycast must pick node-0')
  assert.equal(normal.result.dragMovedNode, true, 'CHECK_DRAG: pointer events must move node-0')
  assert.equal(normal.result.dragRenderChanged, true, 'CHECK_DRAG: pointer move must update rendered pixels')
  assert.equal(normal.result.contextLostHandled, true, 'CHECK_CONTEXT_LOSS: actual event must invoke fallback handler')
  assert.equal(normal.result.fallback, 'context-lost', 'CHECK_CONTEXT_LOSS: actual loss must be observed')
  assert.equal(normal.result.simulationStopped, true, 'CHECK_CLEANUP: simulation must stop')
  assert.equal(normal.result.activeRaf, 0, 'CHECK_CLEANUP: no RAF may remain')
  console.log('PASS s17 graph stack')
  console.log(JSON.stringify({ normal: normal.result, fallback: fallback.result }, null, 2))
}
