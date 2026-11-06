/**
 * S8.4 变异测试：把仓储接线的典型错法逐个放回去，确认断言真的会红。
 *
 * 这个切片的特点：**接错位置时功能看起来完全正常**。
 * 界面能读能写、列表能显示，只是数据在库里是明文，或者锁定后整页打不开。
 * 所以每条变异都对应一种「用起来没问题、但不安全或会丢数据」的写法。
 *
 * 用法：node scripts/mutate-s84.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const MUTATIONS = [
  {
    id: '① 写路径不加密',
    bug: 'create 里 sensitive 恒为 false：库里存明文，界面看不出区别',
    file: 'main/repos/entries.ts',
    old: '      const sensitive = isSensitiveLevel(security)',
    new: '      const sensitive = false && isSensitiveLevel(security)',
    expect: '① 标题在库里是密文'
  },
  {
    id: '② 读路径不解密',
    bug: '适配器 open 直接返回原值：库里是密文，界面上显示 sbenc:v1:…',
    file: 'main/vault/entry-crypto.ts',
    old: [
      '      if (!isSealed(value)) return value',
      '      const vault = getVault()',
      '      if (!vault || !vault.unlocked) return null',
      '      return vault.openField(branchId, entryId, field, value)'
    ].join('\n'),
    new: '      void branchId; void entryId; void field; return value',
    expect: '② 标题读回明文'
  },
  {
    id: '③ 锁定不置空（漏密文给界面）',
    bug: 'locked 时仍返回原值：渲染进程拿到 sbenc:v1:… 密文',
    file: 'main/repos/entries.ts',
    old: '    if (locked) {\n      return { ...row, title: \'\', bodyMd: \'\', fields: {}, roleIds, locked: true }\n    }',
    new: '    if (locked) {\n      return { ...row, title, bodyMd, fields, roleIds, locked: true }\n    }',
    expect: '③ 锁定时标题清空'
  },
  {
    id: '④ 未解锁时静默写明文',
    bug: 'seal 在锁定状态下返回明文而不是抛错——用户以为存了密文',
    file: 'main/vault/entry-crypto.ts',
    old: '    seal(branchId, entryId, field, plain) {\n      return requireVault().sealField(branchId, entryId, field, plain)\n    },',
    new: '    seal(branchId, entryId, field, plain) {\n      const v = getVault()\n      if (!v || !v.unlocked) return plain\n      return v.sealField(branchId, entryId, field, plain)\n    },',
    expect: '④ 未解锁时写入加密分支必须报错'
  },
  {
    id: '⑤ 改标题时重写正文',
    bug: '没改的字段也重新密封：密文变了，锁定时解不开会丢内容',
    file: 'main/repos/entries.ts',
    old: [
      '    if (isSealed(raw)) return raw',
      '    return requireCrypto().seal(branchId, entryId, field, raw)'
    ].join('\n'),
    new: '    return requireCrypto().seal(branchId, entryId, field, raw)',
    expect: '⑤ 只改标题时，正文的密文逐字节不变'
  },
  {
    id: '⑥ 降级时不清密文',
    bug: 'security 改成 shared 但内容仍是密文：库里留下"公开但读不出"的怪条目',
    file: 'main/repos/entries.ts',
    old: [
      '    if (!sensitive) {',
      '      if (!isSealed(raw)) return raw'
    ].join('\n'),
    new: [
      '    if (!sensitive) {',
      '      if (raw) return raw'
    ].join('\n'),
    expect: '⑥ 降级后标题变回明文'
  },
  {
    id: '⑦ 一条坏数据拖垮整页',
    bug: 'hydrate 不接住解不开的字段：整页 listByBranch 抛错，用户看到打不开',
    file: 'main/repos/entries.ts',
    old: '    const openSafely = <T>(fn: () => T | null): T | null => {\n      try {\n        return fn()\n      } catch {\n        return null\n      }\n    }',
    new: '    const openSafely = <T>(fn: () => T | null): T | null => fn()',
    expect: '③ 单个字段解不开不能拖垮整条读取'
  }
]

function run(cmd, args) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`找不到可执行文件 ${cmd}（Windows 上 .cmd 需要 shell）`)
    }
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

  writeFileSync(path, original.replace(m.old, () => m.new), 'utf8')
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
      'out/verify/scripts/verify-s84.js'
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
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s84.js'])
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
