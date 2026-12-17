/**
 * S9 变异测试。
 *
 * 导出的错法都有一个共同点：**文件生成成功、打开也不报错，但内容不该有/该有没有**。
 * 用户拿到的是一个看起来正常的文件。
 *
 * 用法：node scripts/mutate-s9.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NL = String.fromCharCode(10)

const MUTATIONS = [
  {
    id: '① 锁定仍然导出加密内容',
    /* 这里**故意同时打掉两层**（分支级 vaultLocked 判断 + 条目级 locked 判断）：
     * 只打掉外层时，仓储返回的 entry.locked 仍然会把内容挡在文件外，
     * 那条断言就永远抓不到东西。要证明断言有效，得把两道防线一起拆。 */
    bug: '忽略 vaultLocked 与 entry.locked：锁定状态下照样把加密分支的内容写进文件',
    file: 'main/export/collect.ts',
    old: '    if (sensitive && vaultLocked) {',
    new: '    if (sensitive && false) {',
    extraEdit: { old: '      if (entry.locked) {', new: '      if (false) {' },
    expect: '① 锁定导出只剩明文分支的 2 条'
  },
  {
    id: '② 锁定分支被当成没有缺口',
    bug: '跳过加密分支却不标 hasSkipped：用户拿到一个看起来完整、实际残缺的文件',
    file: 'main/export/collect.ts',
    old: '        hasSkipped: own.length > 0',
    new: '        hasSkipped: false',
    expect: '② Markdown 顶部必须有「不完整」警告'
  },
  {
    id: '③ 文件头没有「不完整」警告',
    bug: 'Markdown 顶部不写缺口：只有分支段落里有一行，容易被忽略',
    file: 'main/export/markdown.ts',
    old: '  if (hasGap) {',
    new: '  if (false) {',
    expect: '② Markdown 顶部必须有「不完整」警告'
  },
  {
    id: '④ 明文导出不带安全警告',
    bug: '文件末尾不提示「不再受保护」：用户把明文传到网盘',
    file: 'main/export/markdown.ts',
    old: '  out.push(\n    \'**安全提示**：这份文件是**明文**，不再受保险库保护。\' +',
    new: '  out.push(\n    \'\' +',
    expect: '⑦ Markdown 必须带「不再受保护」警告'
  },
  {
    id: '⑤ JSON 没有 complete 字段语义',
    bug: 'complete 恒为 true：调用方以为拿到了全量数据',
    file: 'main/export/json.ts',
    old: '    complete: !hasSkipped,',
    new: '    complete: true,',
    expect: '② JSON complete = false'
  },
  {
    id: '⑥ 包用固定 salt/iv',
    bug: '每次打包用同一 salt 与 iv：同样内容两次打包密文相同，泄露"内容没变"',
    file: 'main/export/vault-package.ts',
    old: '  const salt = newSalt()',
    new: ['  void newSalt; const salt = Buffer.alloc(16, 7);', '  void randomBytes;'].join(NL),
    extraEdit: { old: 'const iv = randomBytes(12)', new: 'const iv = Buffer.alloc(12, 9)' },
    expect: '⑤ 同样内容两次打包，密文必须不同'
  },
  {
    id: '⑦ 包不加密（只 base64）',
    bug: '包内容原样 base64：看起来是"加密格式"，实际谁都能读',
    file: 'main/export/vault-package.ts',
    old: '  const body = Buffer.concat([cipher.update(plain, \'utf8\'), cipher.final()])',
    new: [
      '  const ignored = Buffer.concat([cipher.update(plain, \'utf8\'), cipher.final()]);',
      '  void ignored;',
      '  const body = Buffer.from(plain, \'utf8\')'
    ].join(NL),
    expect: '④ 用正确密码必须能解开包'
  },
  {
    id: '⑧ 二级密文误报',
    bug: '按分支密级判断"含二级密文"：解锁导出时误报，让解包者白折腾',
    file: 'main/export/vault-package.ts',
    old: '      containsDoubleEncryptedEntries: hasSealedContent,',
    new: '      containsDoubleEncryptedEntries: encryptedBranches.length > 0  || hasSealedContent === hasSealedContent,',
    expect: '⑥ 这里导出时已解锁'
  },
  {
    id: '⑨ JSON 重新带回逐条跳过记录',
    bug: '把「跳过了几条」写回文件：条数与条目 id 都能反推加密分支规模（D51 明确禁止）',
    file: 'main/export/json.ts',
    old: '    counts: {',
    new: '    counts: { ...{ skippedLocked: bundle.branches.filter((b) => b.hasSkipped).length },',
    expect: '② JSON 不再有 counts.skippedLocked'
  },
  {
    id: '⑩ 分支占位里回显条数',
    bug: 'Markdown 缺口提示写「N 条」：一份和十份提示不同，导出文件成了计数探针',
    file: 'main/export/markdown.ts',
    old: "          '> 该分支有内容未导出（保险库锁定 / 内容损坏），这里不是空的。' +",
    new: "          `> 该分支有 ${bundle.entries.length} 条内容未导出（保险库锁定 / 内容损坏），这里不是空的。` +",
    expect: '②b 缺口提示里不许出现数字'
  }
]

function run(cmd, args) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`找不到可执行文件 ${cmd}`)
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

function compile() {
  return run(process.execPath, [resolve(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.verify.json'])
}

let allGood = true
const summary = []

for (const m of MUTATIONS) {
  const path = resolve(ROOT, m.file)
  const original = readFileSync(path, 'utf8')

  if (!original.includes(m.old)) {
    console.log(`✗ ${m.id}：变异点找不到（源码已变），跳过`)
    allGood = false
    summary.push({ id: m.id, verdict: '变异点失配' })
    continue
  }

  let mutated = original.replace(m.old, () => m.new)
  if (m.extraEdit) mutated = mutated.split(m.extraEdit.old).join(m.extraEdit.new)
  writeFileSync(path, mutated, 'utf8')
  try {
    const build = compile()
    if (!build.ok) {
      console.log(`⚠ ${m.id}：变异后编译失败，这不是有效证据`)
      console.log(`   ${(build.out.split('\n').find((l) => l.includes('error')) ?? '').trim()}`)
      allGood = false
      summary.push({ id: m.id, verdict: '编译失败（无效变异）' })
      continue
    }

    const result = run(process.execPath, [
      '--disable-warning=ExperimentalWarning',
      'out/verify/scripts/verify-s9.js'
    ])
    if (result.ok) {
      console.log(`✗ ${m.id}：放回 bug 后仍然全绿 —— 这条断言是假的`)
      allGood = false
      summary.push({ id: m.id, verdict: '仍然全绿（假断言）' })
    } else if (!result.out.includes(m.expect)) {
      console.log(`? ${m.id}：变红了，但不是预期的那条断言`)
      console.log(`   实际红在：${(result.out.split('\n').find((l) => l.includes('断言失败')) ?? '').trim()}`)
      summary.push({ id: m.id, verdict: '红在别的断言上' })
      allGood = false
    } else {
      console.log(`✓ ${m.id}：如期变红 — ${m.bug}`)
      console.log(`   ${(result.out.split('\n').find((l) => l.includes('断言失败')) ?? '').trim()}`)
      summary.push({ id: m.id, verdict: '如期变红' })
    }
  } finally {
    writeFileSync(path, original, 'utf8')
  }
}

const build = compile()
const restored = build.ok
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s9.js'])
  : build

console.log('\n' + '─'.repeat(64))
for (const s of summary) console.log(`${s.verdict.padEnd(22)} ${s.id}`)
console.log('─'.repeat(64))

if (!restored.ok) {
  console.log('✗ 还原后仍未通过，源码可能没恢复干净')
  process.exitCode = 1
} else if (!allGood) {
  console.log('❌ 变异测试：有断言没被证明有效')
  process.exitCode = 1
} else {
  console.log(`✅ 变异测试：${MUTATIONS.length} 条变异全部如期变红，还原后全绿`)
  console.log(restored.out.trim().split('\n').pop())
}
