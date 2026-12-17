import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const scratch = mkdtempSync(join(tmpdir(), 's19-graph-colors-'))
const worktree = join(scratch, 'worktree')
const copied = [
  "renderer/src/graph/graphThreeEdges.ts",
  "renderer/src/graph/graphThreeRing.ts",
  'renderer/src/graph/graphVisuals.ts',
  'renderer/src/graph/graphThreeVisuals.ts',
  'renderer/src/graph/ForceGraph2D.vue',
  'renderer/src/graph/ForceGraph3D.vue',
  'renderer/src/graph/ForceGraph3D.css',
  'renderer/src/graph/graphThreeInteraction.ts',
  'renderer/src/graph/graphThreePoints.ts',
  'renderer/src/graph/StructureGraph.vue',
  'scripts/fixtures/s18-graph-visuals-ui-electron.cjs',
  'scripts/verify-s18-graph-visuals-ui.mjs'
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
  const result = run(process.execPath, ['scripts/verify-s18-graph-visuals-ui.mjs'], worktree)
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

  const threeFile = join(worktree, 'renderer/src/graph/graphThreeVisuals.ts')
  const threeSource = readFileSync(threeFile, 'utf8')
  const blackNodes = threeSource
    .replace('new THREE.MeshBasicMaterial()', 'new THREE.MeshBasicMaterial({ vertexColors: true })')
    .replace("new THREE.MeshBasicMaterial({ wireframe: true })", "new THREE.MeshBasicMaterial({ vertexColors: true, wireframe: true })")
  assert.notEqual(blackNodes, threeSource, '3D black-node mutation was not applied')
  writeFileSync(threeFile, blackNodes)
  buildAndExpectFailure('CHECK_NODE_CANVAS_CONTRAST_3d_darkAppearance')
  writeFileSync(threeFile, threeSource)

  const structureFile = join(worktree, 'renderer/src/graph/StructureGraph.vue')
  const structureSource = readFileSync(structureFile, 'utf8')
  const blackLabels = structureSource.replace('.node text{fill:var(--graph-label);', '.node text{fill:#111111;')
  assert.notEqual(blackLabels, structureSource, 'structure black-label mutation was not applied')
  writeFileSync(structureFile, blackLabels)
  buildAndExpectFailure('CHECK_DARK_LABEL_CONTRAST_structures')
  writeFileSync(structureFile, structureSource)

  console.log('PASS s19 graph color mutations 2/2 (3D black nodes, structure black labels)')
} finally {
  run('git', ['worktree', 'remove', '--force', worktree])
  rmSync(scratch, { recursive: true, force: true })
}
