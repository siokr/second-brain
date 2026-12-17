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
  'renderer/src/graph/graphLabels3D.ts',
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
  const legacyScale = threeSource.replace('nodeRadiusPx(props.nodeSize) * .29', 'nodeRadiusPx(props.nodeSize) * .68')
  assert.notEqual(legacyScale, threeSource, 'legacy 3D scale mutation was not applied')
  writeFileSync(threeFile, legacyScale)
  buildAndExpectFailure('CHECK_3D_SMALLER_THAN_LEGACY')
  writeFileSync(threeFile, threeSource)

  /* 使用反馈：把放大一档的旧系数 .48 放回来，「节点太大号」的验收必须红。 */
  const oversized = threeSource.replace('nodeRadiusPx(props.nodeSize) * .29', 'nodeRadiusPx(props.nodeSize) * .48')
  assert.notEqual(oversized, threeSource, 'oversized 3D node mutation was not applied')
  writeFileSync(threeFile, oversized)
  buildAndExpectFailure('CHECK_3D_NOT_OVERSIZED')
  writeFileSync(threeFile, threeSource)

  /* 使用反馈：标签坐标不取整（半像素落点让 DOM 文字发虚）必须被抓住。 */
  const labelsFile = join(worktree, 'renderer/src/graph/graphLabels3D.ts')
  const labelsSource = readFileSync(labelsFile, 'utf8')
  const blurryLabels = labelsSource.replace('x:Math.round((projected.x+1)*width/2),y:Math.round((1-projected.y)*height/2)', 'x:(projected.x+1)*width/2,y:(1-projected.y)*height/2')
  assert.notEqual(blurryLabels, labelsSource, 'blurry 3D label mutation was not applied')
  writeFileSync(labelsFile, blurryLabels)
  buildAndExpectFailure('CHECK_3D_LABELS_CRISP')
  writeFileSync(labelsFile, labelsSource)

  const visualsFile = join(worktree, 'renderer/src/graph/graphVisuals.ts')
  const visualsSource = readFileSync(visualsFile, 'utf8')
  const mergedTiers = visualsSource.replace('normal: 4.5,', 'normal: 3,')
  assert.notEqual(mergedTiers, visualsSource, 'merged size tiers mutation was not applied')
  writeFileSync(visualsFile, mergedTiers)
  buildAndExpectFailure('CHECK_3D_SIZE_(ORDER|GAPS)')

  console.log('PASS s19 3D size mutations 4/4 (legacy .68 scale, oversized .48, merged compact/normal tiers, blurry labels)')
} finally {
  run('git', ['worktree', 'remove', '--force', worktree])
  rmSync(scratch, { recursive: true, force: true })
}
