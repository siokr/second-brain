/**
 * S8.4 迁移的变异测试。
 *
 * 迁移是这个项目里**唯一会批量改写真实数据**的操作。
 * 它的错法都有一个共同点：跑完了、没报错、看起来成功了。
 *
 * 用法：node scripts/mutate-s84-migrate.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 源码片段用**数组 join** 表达，不手写带反斜杠 n 的字符串字面量。
 *
 * 为什么：这些片段要写进本文件（一个 JS 文件），
 * 手写 'a\nb' 时反斜杠极易在多层转义里丢掉，变成真正的换行 → 语法错误。
 * 数组形式没有转义层，写多少次都不会坏。
 */
const NL = String.fromCharCode(10)

const MUTATIONS = [
  {
    id: '① 不备份就迁移',
    bug: '备份验证失败也继续迁移：写坏了没有可信的回退副本',
    file: 'main/vault/migrate.ts',
    old: "      message: `迁移前备份失败，已中止（数据未改动）：${backup.problem ?? '未知原因'}`",
    new: "      message: `迁移中止`,",
    expect: '① 提示要说明是备份失败'
  },
  {
    id: '② 校验用「能解开就算过」',
    bug: '不比内容，只判断 not locked：类型退化（3.8 → "3.8"）溜过去',
    file: 'main/vault/migrate.ts',
    old: '    if (!sameSnapshot(snapshotOf(after), item.before)) {',
    new: ['    void sameSnapshot; void snapshotOf', '    if (false) {'].join(NL),
    expect: '② 类型退化必须让迁移报告失败'
  },
  {
    id: '③ 校验失败仍删备份',
    bug: '不管 ok 都删备份：失败时用户失去了唯一的回退手段',
    file: 'main/vault/migrate.ts',
    old: ['  if (deleteBackup) {', '    const dir = backup.result.dir'].join(NL),
    new: ['  void deleteBackup', '  if (true) {', '    const dir = backup.result.dir'].join(NL),
    expect: '③ 按设置保留备份'
  },
  {
    id: '④ 成功时不删备份（明文永久留存）',
    bug: 'deleteBackupOnSuccess 默认 false：加密前的明文永久躺在磁盘上',
    file: 'main/vault/migrate.ts',
    old: '  const deleteBackup = options.deleteBackupOnSuccess ?? true',
    new: '  const deleteBackup = options.deleteBackupOnSuccess ?? false',
    expect: '校验通过后明文备份必须被删除'
  },
  {
    id: '⑤ 中途失败继续跑',
    bug: '一条失败后不停：后面每条都在错误状态下写，问题被放大',
    file: 'main/vault/migrate.ts',
    old: '      break',
    new: '      void 0',
    expect: '⑤ 一条失败后必须立刻停止'
  },
  {
    id: '⑥ 未解锁也照跑',
    bug: '不检查 unlocked：锁定状态下 seal 会抛错，但报错信息误导（说是备份问题）',
    file: 'main/vault/migrate.ts',
    old: '  if (!vault.unlocked) {',
    new: ['  void vault', '  if (false) {'].join(NL),
    expect: '⑦ 提示要先解锁'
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
      'out/verify/scripts/verify-s84-migrate.js'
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
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s84-migrate.js'])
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
