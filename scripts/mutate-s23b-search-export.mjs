import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/* S23B 第三片的变异证明：把「报数」的旧写法放回去，隔离验收必须变红。
 * 每条变异都对应 D51 里一句具体禁令，防止以后有人顺手把数字加回来。 */
const cwd = fileURLToPath(new URL('..', import.meta.url))
const files = {
  search: fileURLToPath(new URL('../main/search/index.ts', import.meta.url)),
  collect: fileURLToPath(new URL('../main/export/collect.ts', import.meta.url)),
  json: fileURLToPath(new URL('../main/export/json.ts', import.meta.url)),
  markdown: fileURLToPath(new URL('../main/export/markdown.ts', import.meta.url)),
  ipc: fileURLToPath(new URL('../main/ipc/export.ts', import.meta.url))
}
const original = Object.fromEntries(
  Object.entries(files).map(([key, file]) => [key, readFileSync(file, 'utf8')])
)

const run = (args) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 180000 })
const verify = () => {
  const compile = run(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'])
  if (compile.status !== 0) throw new Error(`tsc failed: ${compile.stderr || compile.stdout}`)
  return run(['scripts/verify-s23b-search-export.mjs'])
}

const mutations = [
  {
    name: 'search counts locked entries into scanned',
    file: 'search',
    before: '      complete = false\n      continue\n    }',
    after:
      '      complete = false\n      scanned += repos.entries.listByBranch(branch.id, { limit: 1000 }).length\n      continue\n    }'
  },
  {
    name: 'collect leaks locked branch entryCount',
    file: 'collect',
    before: '        entryCount: 0,',
    after: '        entryCount: hidden,'
  },
  {
    name: 'collect drops hasSkipped flag',
    file: 'collect',
    before: '        hasSkipped: hidden > 0',
    after: '        hasSkipped: false'
  },
  {
    name: 'json re-adds counts.skippedLocked',
    file: 'json',
    before: '      branches: bundle.branches.length,\n      hasSkipped\n    },',
    /* 用对象展开绕开多余属性检查：TS 编译不过的变异证明不了断言会红 */
    after:
      '      branches: bundle.branches.length,\n      hasSkipped,\n      ...{ skippedLocked: bundle.skippedCount }\n    },'
  },
  {
    name: 'markdown reports the skipped count',
    file: 'markdown',
    before: "      '> - 解锁后重新导出，才能拿到这些内容。缺了多少条这里不作说明。'",
    after: '      `> - 解锁后重新导出才能拿到。本次缺了 ${bundle.skippedCount} 条。`'
  },
  {
    name: 'export ipc message appends the skipped count',
    file: 'ipc',
    before: "        message: buildMessage(payload.format, entryCount, hasSkipped),",
    after:
      "        message:\n          buildMessage(payload.format, entryCount, hasSkipped) +\n          (hasSkipped ? `漏了 ${skippedCount} 条` : ''),"
  }
]

let caught = 0
try {
  for (const mutation of mutations) {
    const source = original[mutation.file]
    const occurrences = source.split(mutation.before).length - 1
    assert.equal(occurrences, 1, `${mutation.name}: target must occur exactly once, found ${occurrences}`)
    let mutated = source.replace(mutation.before, mutation.after)
    if (mutation.file === 'ipc') {
      mutated = mutated.replace('let entryCount: number', 'let entryCount: number\n      let skippedCount = 0')
        .replace('entryCount = bundle.entries.length', 'entryCount = bundle.entries.length\n        skippedCount = bundle.skippedCount')
    }
    assert.notEqual(mutated, source, `${mutation.name}: mutation must change the source`)
    writeFileSync(files[mutation.file], mutated)
    try {
      const result = verify()
      assert.notEqual(result.status, 0, `${mutation.name}: restored old behavior unexpectedly passed`)
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.match(
        output,
        /AssertionError/,
        `${mutation.name}: failure must be an AssertionError, got: ${output.slice(-1200)}`
      )
      caught += 1
      console.log(`PASS mutation ${mutation.name}: restored old behavior fails the exit assertion`)
    } finally {
      writeFileSync(files[mutation.file], original[mutation.file])
    }
  }
} finally {
  for (const [key, file] of Object.entries(files)) writeFileSync(file, original[key])
}
for (const [key, file] of Object.entries(files)) {
  assert.equal(readFileSync(file, 'utf8'), original[key], `${key}: source was not restored`)
}
const green = verify()
assert.equal(green.status, 0, `restored code failed: ${green.stderr || green.stdout}`)
console.log(`PASS restored code: exit assertion green (${caught}/${mutations.length} mutations caught)`)
