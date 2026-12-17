import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/* S23B 镜像锁定投影的变异证明：
 * 把「只看分支密级」「不看锁定态」「计数含敏感条目」「状态缓存不重算」四条旧逻辑分别放回去，
 * verify-s23b-mirror 必须都变红；恢复后必须绿。 */
const root = fileURLToPath(new URL('..', import.meta.url))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, timeout) =>
  spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function compile(label) {
  const tsc = run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000)
  if (tsc.error || tsc.status !== 0) throw new Error(`${label}: tsc failed:\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
}

const verifyMirror = () => run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s23b-mirror.js'], 120000)

const mutations = [
  {
    file: 'main/mirror/sync.ts',
    name: '只按分支密级判断（不看条目自身密级）',
    before: '        if (isSensitiveLevel(entry.security) || entry.locked === true) {',
    after: '        if (entry.locked === true) {'
  },
  {
    file: 'main/mirror/sync.ts',
    name: '不看锁定态（锁着时写「未命名」空壳）',
    before: '        if (isSensitiveLevel(entry.security) || entry.locked === true) {',
    after: '        if (isSensitiveLevel(entry.security)) {'
  },
  {
    file: 'main/mirror/sync.ts',
    name: '可见计数把敏感条目也算进去',
    before: `        if (isSensitiveLevel(entry.security) || entry.locked === true) {
          hiddenInBranch = true
          continue
        }

        visibleEntries += 1`,
    after: `        visibleEntries += 1
        if (isSensitiveLevel(entry.security) || entry.locked === true) {
          hiddenInBranch = true
          continue
        }`
  },
  {
    file: 'main/mirror/scheduler.ts',
    name: '锁定状态变了仍返回上次结果',
    before: '  if (lastResult && (isLocked === undefined || locked === lastLocked)) return lastResult',
    after: '  if (lastResult && (isLocked === undefined || locked === lastLocked || true)) return lastResult'
  }
]

/* 按文件分组备份：sync.ts 有 3 条变异，必须在原始内容上逐条替换 */
const originals = new Map()
const sourceOf = (file) => {
  if (!originals.has(file)) originals.set(file, readFileSync(join(root, file), 'utf8'))
  return originals.get(file)
}
const restore = (file) => writeFileSync(join(root, file), sourceOf(file), 'utf8')

let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const source = sourceOf(mutation.file)
    assert.equal(source.split(mutation.before).length - 1, 1, `${mutation.name}: target must occur exactly once in ${mutation.file}`)
    writeFileSync(join(root, mutation.file), source.replace(mutation.before, mutation.after), 'utf8')
    try {
      compile(label)
      const result = verifyMirror()
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: old behavior unexpectedly passed`)
      assert.match(output, /断言失败/, `${mutation.name}: failed at the wrong assertion:\n${tail(output)}`)
      caught += 1
      const line = output.split(/\r?\n/).map((text) => text.trim()).find((text) => text.startsWith('Error: 断言失败')) ?? ''
      console.log(`PASS ${label} [${mutation.name}] -> ${line.slice(0, 150)}`)
    } finally {
      restore(mutation.file)
    }
  }
  for (const file of originals.keys()) {
    assert.equal(readFileSync(join(root, file), 'utf8'), sourceOf(file), `${file}: source was not restored`)
  }
  compile('restored green')
  const green = verifyMirror()
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  console.log(`PASS restored code: mirror locked projection green (${caught}/${mutations.length} mutations caught)`)
} finally {
  for (const file of originals.keys()) restore(file)
}
