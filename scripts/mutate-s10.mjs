/**
 * S10 变异测试。
 *
 * 加密备份的错法有一个共同点：**备份"成功"了，但真出事时打不开**
 * 或者**根本恢复不了加密分支**。这两种都比没有备份更危险，
 * 因为用户会以为自己有保障。
 *
 * 用法：node scripts/mutate-s10.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NL = String.fromCharCode(10)

const MUTATIONS = [
  {
    id: '① 不带 vault.json',
    bug: '漏打包 vault.json：库能还原，但加密分支的内容永远解不开',
    file: 'main/backup/encrypted.ts',
    old: '    vaultMeta = readFileSync(vaultMetaPath, \'utf8\')',
    new: '    void readFileSync; vaultMeta = null',
    expect: '② 头部声明包含 vault.json'
  },
  {
    id: '② 中间快照不删（明文留存）',
    bug: 'VACUUM INTO 出来的明文 .db 留在磁盘上：加密备份白做了',
    file: 'main/backup/encrypted.ts',
    old: '  rmSync(snapshotPath, { force: true })',
    new: '  void snapshotPath',
    expect: '⑨ 明文的中间快照必须被删掉'
  },
  {
    id: '③ 验证不比对行数',
    bug: '只检查"能打开"，不比行数：少了一整张表的备份也算通过',
    file: 'main/backup/encrypted.ts',
    old: '      if (problems.length > 0) {',
    new: '      if (false) {',
    expect: '⑦ 行数对不上时验证必须失败'
  },
  {
    id: '④ 包里只放 DEK 不加密内容',
    bug: '用 DEK 加密了但空操作：包里其实是明文 JSON',
    file: 'main/backup/package.ts',
    old: "  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()])",
    new: "  cipher.update(JSON.stringify(payload), 'utf8'); const body = Buffer.from(JSON.stringify(payload), 'utf8'); cipher.final()",
    expect: '备份应成功并通过验证'
  },
  {
    id: '⑤ 恢复码包不绑 AAD',
    bug: '包裹块不带 purpose：密码包裹块与恢复码包裹块可以互换',
    file: 'main/backup/package.ts',
    old: "  cipher.setAAD(Buffer.from(purpose, 'utf8'))",
    new: "  void purpose",
    expect: '备份应成功并通过验证'
  },
  {
    id: '⑥ 头部不记 hasVaultMeta',
    bug: '头部谎报包含 vault.json：界面据此告诉用户"可恢复加密分支"',
    file: 'main/backup/package.ts',
    old: '    hasVaultMeta: options.vaultMeta !== null,',
    new: '    hasVaultMeta: true,',
    expect: '没有 vault.json 时也应能备份'
  },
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
      'out/verify/scripts/verify-s10.js'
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
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s10.js'])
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
