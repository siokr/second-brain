import { spawnSync } from 'node:child_process'

const ui = [
  'locked-refresh-ui',
  '3d-auto-pin-ui',
  '3d-relayout-clears-pin-ui',
  '3d-simulation-never-idles-ui',
  '3d-context-fallback-disabled-ui',
  'overlay-progressive-ui',
  'threshold-auto-switch-ui'
]
function run(script, filter) {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, S17_MUTATION_FILTER: filter.join(',') }, timeout: 900000 })
  process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? '')
  if (result.status !== 0) process.exit(result.status ?? 1)
}
run('scripts/mutate-s17-graph-ui.mjs', ui)
run('scripts/mutate-s17-graph-structures.mjs', ['pin-leak'])
run('scripts/mutate-s17-graph-performance.mjs', [])
console.log('PASS S17 graph mutations: 11/11 条变异如期变红，源码恢复后通过')
