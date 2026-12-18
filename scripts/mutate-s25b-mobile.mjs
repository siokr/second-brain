import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S25B 手机只读包的变异证明：把「解锁态导出混进敏感条目」「hasHidden 恒 false」
 * 「空分支也进手机包」「模板字段名丢了」「布尔字段说 true」「空字段也显示」
 * 「数据段不转义 </script>」「页面引了外部样式」这些旧 bug 分别放回去，
 * verify-s25b-mobile-package 必须都变红；恢复后必须绿。
 * 每条变异前断言 anchor 在源文件里恰好出现一次。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, timeout) =>
  spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function compile(label) {
  const tsc = run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000)
  if (tsc.error || tsc.status !== 0) {
    throw new Error(`${label}: tsc failed:\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
  }
}

const verifyPackage = () =>
  run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s25b-mobile-package.js'], 120000)

const BUNDLE = 'main/mobile/phone-bundle.ts'
const PAGE = 'main/mobile/phone-page.ts'

const mutations = [
  {
    name: '大分支只读第一页',
    file: 'main/export/collect.ts',
    before: 'if (!snapshot || page.length < limit) return',
    after: 'if (page.length <= limit) return'
  },
  {
    name: '恢复全局 5000 条截断',
    file: 'main/export/collect.ts',
    before: 'snapshot ? Infinity',
    after: 'snapshot ? 5000'
  },
  {
    name: '公开分支未先按密级过滤',
    file: 'main/export/collect.ts',
    before: 'visibleOnly: snapshot',
    after: 'visibleOnly: false'
  },
  {
    name: '解锁态导出混进敏感条目（vaultLocked 不再固定为 true）',
    file: BUNDLE,
    before: '    vaultLocked: true,\n    publicSnapshot: true,',
    after: '    vaultLocked: false,'
  },
  {
    name: 'hasHidden 恒 false（密级缺口不再提示）',
    file: BUNDLE,
    before: '    hasHidden: collection.branches.some((branch) => branch.hasSkipped),',
    after: '    hasHidden: false,'
  },
  {
    name: '没有可读条目的分支也进手机只读包',
    file: BUNDLE,
    before: '    .filter((branch) => branch.entryCount > 0)',
    after: '    .filter(() => true)'
  },
  {
    name: '模板字段名丢了（label 退化成 key）',
    file: BUNDLE,
    before: 'labels.set(field.key, field.label?.trim() || field.key)',
    after: 'labels.set(field.key, field.key)'
  },
  {
    name: '布尔字段直接说 true / false',
    file: BUNDLE,
    before: "  if (typeof value === 'boolean') return value ? '是' : '否'",
    after: '  if (typeof value === \'boolean\') return String(value)'
  },
  {
    name: '空白字段也原样显示',
    file: BUNDLE,
    before: "  return text.trim() === '' ? null : text",
    after: '  return text'
  },
  {
    name: '数据段不转义 < >（正文里的 </script> 能破出脚本标签）',
    file: PAGE,
    before: "    .replace(/</g, '\\\\u003c')",
    after: "    .replace(/</g, '<')"
  },
  {
    name: '页面引了外部样式表（离线被破坏）',
    file: PAGE,
    before: "'<title>第二大脑 · 手机只读</title>',",
    after: "'<title>第二大脑 · 手机只读</title>',\n    '<link rel=\"stylesheet\" href=\"https://example.com/app.css\">',"
  }
]

const files = [...new Set(mutations.map((mutation) => mutation.file))]
const originals = new Map(files.map((file) => [file, readFileSync(join(root, file), 'utf8')]))
const restore = () => {
  for (const [file, content] of originals) writeFileSync(join(root, file), content, 'utf8')
}

const started = Date.now()
let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const at = Date.now()
    const original = originals.get(mutation.file)
    assert.ok(original, `${mutation.file}: missing original`)
    assert.equal(
      original.split(mutation.before).length - 1,
      1,
      `${mutation.name}: target must occur exactly once in ${mutation.file}`
    )
    writeFileSync(join(root, mutation.file), original.replace(mutation.before, mutation.after), 'utf8')
    try {
      compile(label)
      const result = verifyPackage()
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: old behavior unexpectedly passed`)
      assert.match(output, /断言失败/, `${mutation.name}: failed at the wrong assertion:\n${tail(output)}`)
      caught += 1
      const line =
        output
          .split(/\r?\n/)
          .map((text) => text.trim())
          .find((text) => text.includes('断言失败')) ?? ''
      console.log(`PASS ${label} [${mutation.name}] (${((Date.now() - at) / 1000).toFixed(1)}s) -> ${line.slice(0, 160)}`)
    } finally {
      restore()
    }
  }
  for (const [file, content] of originals) {
    assert.equal(readFileSync(join(root, file), 'utf8'), content, `${file}: source was not restored`)
  }
  compile('restored green')
  const green = verifyPackage()
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  const passLine =
    greenOutput
      .split(/\r?\n/)
      .map((text) => text.trim())
      .find((text) => text.includes('✅')) ?? ''
  console.log(
    `PASS restored code: S25B mobile package green (${caught}/${mutations.length} mutations caught) in ${(
      (Date.now() - started) /
      1000
    ).toFixed(1)}s`
  )
  if (passLine) console.log(passLine)
} finally {
  restore()
}
