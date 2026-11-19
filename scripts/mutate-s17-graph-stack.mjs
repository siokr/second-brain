import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const prototypePath = fileURLToPath(new URL('./prototypes/s17-force-graph.mjs', import.meta.url))
const verifierPath = fileURLToPath(new URL('./verify-s17-graph-stack.mjs', import.meta.url))
const original = await readFile(prototypePath, 'utf8')
const mutations = [
  { id:'CHECK_NODE_COUNT', from:'Array.from({length:100}', to:'Array.from({length:99}' },
  { id:'CHECK_DRAG', from:"canvas.addEventListener('pointermove',onPointerMove)", to:"canvas.addEventListener('pointernoop',onPointerMove)" },
  { id:'CHECK_FALLBACK', from:"mode === 'forced-fallback'", to:'false' },
]

let passed = 0
try {
  for (const mutation of mutations) {
    assert.ok(original.includes(mutation.from), `${mutation.id}: mutation target missing`)
    await writeFile(prototypePath, original.replace(mutation.from, mutation.to), 'utf8')
    const run = spawnSync(process.execPath, [verifierPath], {
      cwd: root,
      env: { ...process.env, S17_GRAPH_PROTOTYPE: prototypePath },
      encoding: 'utf8',
      timeout: 30000,
    })
    const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
    const wentRed = run.status !== 0 && output.includes(mutation.id)
    console.log(`${wentRed ? '✓' : '✗'} ${mutation.id} ${wentRed ? '如期变红' : '未被守卫捕获'}`)
    if (wentRed) {
      const evidence = output.split(/\r?\n/).find((line) => line.includes(mutation.id))
      console.log(`  ${evidence?.trim()}`)
      passed += 1
    }
  }
} finally {
  await writeFile(prototypePath, original, 'utf8')
}

console.log(`${passed}/${mutations.length} 条图栈变异如期变红，原型源码已恢复`)
if (passed !== mutations.length) process.exitCode = 1
