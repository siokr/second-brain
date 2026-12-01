import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CAPTURE_NAMES, publishCaptureSet, validateCaptureManifest } from './fixtures/s18-capture-utils.mjs'
import { successfulRun } from './fixtures/s18-evidence-utils.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const destination = resolve(root, 'docs/assets')
const electron = resolve(root, 'node_modules/electron/dist/electron.exe')
let temp
try {
  temp = mkdtempSync(resolve(tmpdir(), 's18-graph-capture-'))
  const output = resolve(temp, 'output'), profile = resolve(temp, 'profile')
  mkdirSync(output); mkdirSync(profile)
  const startedAt = Date.now(), env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(electron, ['scripts/fixtures/s18-graph-capture-app', '--no-sandbox', `--output=${output}`, `--profile=${profile}`], {
    cwd: root, env, encoding: 'utf8', timeout: 120000
  })
  process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? '')
  const outcome = successfulRun({ ...result, stdout: `${result.stdout ?? ''}CAPTURE_PROCESS_OK` }, 'CAPTURE_PROCESS_OK')
  assert.equal(outcome.infra, false, `CHECK_S18_CAPTURE_INFRA: ${outcome.detail}`)
  assert.equal(result.status, 0, `CHECK_S18_CAPTURE_EXIT: ${outcome.detail}`)
  const manifest = JSON.parse(readFileSync(resolve(output, 'manifest.json'), 'utf8'))
  validateCaptureManifest({ manifest, output, startedAt })
  publishCaptureSet({ output, destination })
  for (const file of manifest.files) console.log(`CAPTURE ${file.name} ${file.size} bytes ${file.sha256.slice(0, 12)} workbench=${file.layout.workbenchWidth}px`)
  assert.equal(manifest.files.length, CAPTURE_NAMES.length)
} finally {
  if (temp) rmSync(temp, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 })
}
