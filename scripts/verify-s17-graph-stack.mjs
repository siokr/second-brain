import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const prototypeUrl = new URL('./prototypes/s17-force-graph.mjs', import.meta.url)
const prototypePath = fileURLToPath(prototypeUrl)
const electronPath = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))

if (!existsSync(prototypePath)) {
  throw new Error('missing prototype result: scripts/prototypes/s17-force-graph.mjs does not exist')
}

async function runProbe(mode) {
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
    const child = spawn(electronPath, [outputDirectory, '--no-sandbox', '--disable-background-timer-throttling', `--probe-mode=${mode}`, `--result-file=${resultPath}`, `--profile-path=${profilePath}`], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, SECOND_BRAIN_GRAPH_PROBE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (code) => {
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

assert.equal(fallback.result.contextLostHandled, true, 'forced fallback handler must run')
assert.equal(fallback.result.fallback, 'forced', 'forced fallback must be reported explicitly')

if (!normal.result.webgl) {
  console.error('BLOCKED: real WebGL is unavailable; forced fallback passed but cannot substitute for the normal path')
  console.error(JSON.stringify({ normal: normal.result, fallback: fallback.result }, null, 2))
  process.exitCode = 2
} else {
  assert.equal(normal.code, 0, normal.stderr)
  assert.ok(normal.result.renderedPixels > 0, 'scene must render non-background pixels')
  assert.equal(normal.result.pickedNode, 'node-0', 'raycaster must pick the known node')
  assert.equal(normal.result.dragMovedNode, true, 'simulated drag must move node-0')
  assert.equal(normal.result.contextLostHandled, true, 'context loss must invoke fallback handler')
  console.log('PASS s17 graph stack')
  console.log(JSON.stringify({ normal: normal.result, fallback: fallback.result }, null, 2))
}
