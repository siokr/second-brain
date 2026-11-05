/**
 * S8.2 变异测试：把恢复码的典型错法逐个放回去，确认断言真的会红。
 *
 * 恢复码这个切片的特殊风险：**生成得漂亮，真出事时救不回数据**。
 * 「12 个词能生成、能解析」这类测试在下面每一种错法下都是绿的，
 * 所以必须用「端到端解出真实加密数据」那条断言来守。
 *
 * 用法：node scripts/mutate-s82.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const MUTATIONS = [
  {
    id: '① 不校验恢复码',
    bug: 'parseRecoveryCode 跳过校验字节：抄错一个词也能"通过"，然后用错的密钥去解',
    file: 'main/crypto/recovery.ts',
    old: '  if (expected !== actual) {',
    new: '  if (false && expected !== actual) {',
    expect: '① 抄错一个词必须被校验位拦住'
  },
  {
    id: '② 词表外的词静默当成 0',
    bug: '不认识的词当作第 0 个字节处理，不报「第几个词不认识」',
    file: 'main/crypto/recovery.ts',
    old: '    if (!WORD_INDEX.has(word)) bad.push({ index: index + 1, word })',
    new: '    if (!WORD_INDEX.has(word)) bad.push({ index: index * 0, word: "" })',
    expect: '这些词不在恢复码词表里：第 0 个'
  },
  {
    id: '③ 恢复码 KEK 用错熵',
    bug: '用整个 12 字节（含校验字节）当熵，而不是前 11 字节——生成与解析不对称',
    file: 'main/crypto/recovery.ts',
    old: '  const entropy = bytes.subarray(0, ENTROPY_BYTES)',
    new: '  const entropy = bytes',
    expect: '自己生成的恢复码必须能解析回来'
  },
  {
    id: '④ 恢复码没能包裹 masterKey',
    bug: 'wrappedByRecovery 其实是被密码 KEK 包裹的（两条路没分开），恢复码永远解不开',
    file: 'main/crypto/store.ts',
    old: '      wrappedByRecovery: sealBytes(recoveryKek, masterKey, AAD_BY_RECOVERY).toString(\'base64\'),',
    new: '      wrappedByRecovery: sealBytes(passwordKek, masterKey, AAD_BY_RECOVERY).toString(\'base64\'),',
    expect: '③ 用恢复码能解锁'
  },
  {
    id: '⑤ 改密码时不重新包裹',
    bug: 'changePassword 只改 salt 不重新包裹 masterKey：旧密码仍能解，新密码解不开',
    file: 'main/crypto/store.ts',
    old: "      wrappedByPassword: sealBytes(newKek, masterKey, AAD_BY_PASSWORD).toString('base64'),\n      updatedAt: Date.now()\n    })\n\n    masterKey.fill(0)\n    newKek.fill(0)\n  }\n\n  /**\n   * 用恢复码重设主密码。",
    new: "      updatedAt: Date.now()\n    })\n\n    masterKey.fill(0)\n    newKek.fill(0)\n  }\n\n  /**\n   * 用恢复码重设主密码。",
    expect: '④ 新密码能解锁'
  },
  {
    id: '⑥ vault.json 裸存 masterKey',
    bug: '把 masterKey 明文写进 vault.json（省事，但等于没加密）',
    file: 'main/crypto/store.ts',
    old: '      checkBlock: makeCheckBlock(masterKey),',
    new: [
      "      checkBlock: makeCheckBlock(masterKey),",
      "      ...({ masterKeyRaw: masterKey.toString('base64') } as Record<string, string>),"
    ].join('\n'),
    expect: '⑥ vault.json 只有预期的这些键'
  }
]

function run(cmd, args) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(`找不到可执行文件 ${cmd}（Windows 上 .cmd 需要 shell，本脚本统一走 node 直接调入口）`)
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
      'out/verify/scripts/verify-s82.js'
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
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s82.js'])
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
