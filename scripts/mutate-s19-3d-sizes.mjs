import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scratch = mkdtempSync(join(tmpdir(), 's19-3d-sizes-mutate-'))
const worktree = join(scratch, 'worktree')
const copied = [
  "renderer/src/graph/graphThreeEdges.ts",
  "renderer/src/graph/graphThreeRing.ts",
  'renderer/src/graph/ForceGraph3D.vue',
  'renderer/src/graph/graphThreeInteraction.ts',
  'renderer/src/graph/graphThreePoints.ts',
  'renderer/src/graph/graphThreeVisuals.ts',
  'renderer/src/graph/graphVisuals.ts',
  'scripts/fixtures/s19-3d-sizes-electron.cjs',
  'scripts/verify-s19-3d-sizes.mjs'
]
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

function run(command, args, cwd = root, timeout = 180000) {
  return spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout })
}

function requireSuccess(result, label) {
  assert.equal(result.status, 0, `${label}: ${result.error?.message || result.stderr || result.stdout}`)
}

function buildAndExpectFailure(marker) {
  requireSuccess(run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm run build'], worktree), 'mutation build')
  const result = run(process.execPath, ['scripts/verify-s19-3d-sizes.mjs'], worktree)
  const output = `${result.stdout}\n${result.stderr}`
  assert.notEqual(result.status, 0, `mutant unexpectedly passed: ${marker}`)
  assert.match(output, new RegExp(marker), `wrong failure for ${marker}: ${output}`)
}

try {
  requireSuccess(run('git', ['worktree', 'add', '--detach', worktree, 'HEAD']), 'create mutation worktree')
  for (const relative of copied) {
    const target = join(worktree, relative)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(root, relative), target)
  }
  symlinkSync(join(root, 'node_modules'), join(worktree, 'node_modules'), 'junction')

  const threeFile = join(worktree, 'renderer/src/graph/ForceGraph3D.vue')
  const threeSource = readFileSync(threeFile, 'utf8')
  const legacyScale = threeSource.replace('nodeRadiusPx(props.nodeSize) * .48', 'nodeRadiusPx(props.nodeSize) * .68')
  assert.notEqual(legacyScale, threeSource, 'legacy 3D scale mutation was not applied')
  writeFileSync(threeFile, legacyScale)
  buildAndExpectFailure('CHECK_3D_SMALLER_THAN_LEGACY')
  writeFileSync(threeFile, threeSource)

  const visualsFile = join(worktree, 'renderer/src/graph/graphVisuals.ts')
  const visualsSource = readFileSync(visualsFile, 'utf8')
  const mergedTiers = visualsSource.replace('normal: 4.5,', 'normal: 3,')
  assert.notEqual(mergedTiers, visualsSource, 'merged size tiers mutation was not applied')
  writeFileSync(visualsFile, mergedTiers)
  buildAndExpectFailure('CHECK_3D_SIZE_ORDER')

  console.log('PASS s19 3D size mutations 2/2 (legacy .68 scale, merged compact/normal tiers)')
} finally {
  run('git', ['worktree', 'remove', '--force', worktree])
  rmSync(scratch, { recursive: true, force: true })
}
