import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/* 备份列表耗时回归：把「整包读」放回去必须让 verify-s10-backup-list.mjs 变红。 */
const root = fileURLToPath(new URL('..', import.meta.url))
const relative = 'main/backup/encrypted.ts'
const original = readFileSync(join(root, relative))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, timeout) => spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)
const restore = () => writeFileSync(join(root, relative), original)

function compile(label) {
  const tsc = run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000)
  if (tsc.error || tsc.status !== 0) throw new Error(`${label}: tsc failed:\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
}
const verifyList = () => run(process.execPath, ['scripts/verify-s10-backup-list.mjs'], 120000)

const mutations = [
  {
    name: '备份列表重新整包读',
    before: '        if (partial) return partial',
    after: '        if (partial && tail.length < 0 && head.length < 0) return partial',
    expect: /CHECK_BACKUP_LIST_AVOIDS_FULL_READ/
  },
  {
    name: '结尾片段 base64 对不齐（退回整包读）',
    before: '        const region = size - magicBytes - 1',
    after: '        const region = size - magicBytes',
    expect: /CHECK_BACKUP_LIST_AVOIDS_FULL_READ|CHECK_BACKUP_LIST_HEADER/
  }
]

let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const source = original.toString('utf8')
    assert.equal(source.split(mutation.before).length - 1, 1, `${mutation.name}: target must occur exactly once`)
    writeFileSync(join(root, relative), source.replace(mutation.before, mutation.after), 'utf8')
    try {
      compile(label)
      const result = verifyList()
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: restored slow path unexpectedly passed`)
      assert.match(output, mutation.expect, `${mutation.name}: failed at the wrong assertion:\n${tail(output)}`)
      caught += 1
      const line = output.split(/\r?\n/).map((text) => text.trim()).find((text) => text.startsWith('AssertionError')) ?? ''
      console.log(`PASS ${label} [${mutation.name}] -> ${line.slice(0, 150)}`)
    } finally {
      restore()
    }
  }
  assert.ok(readFileSync(join(root, relative)).equals(original), `${relative}: source bytes were not restored`)
  compile('restored green')
  const green = verifyList()
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  console.log(`PASS restored code: backup list fast (${caught}/${mutations.length} mutations caught)`)
} finally {
  restore()
}
