/**
 * S10 调度的变异测试。
 *
 * 这一片的错法全都「安静」：不备份、重复备份、删光备份。
 * 用户界面上一切正常，直到真出事那天。
 *
 * 用法：node scripts/mutate-s10-schedule.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NL = String.fromCharCode(10)

const MUTATIONS = [
  {
    id: '① 今天已备份还重复备份',
    bug: '不检查同一天：每次定时检查都备份一次，一天几十份',
    file: 'main/backup/config.ts',
    old: '  if (sameDay) return false',
    new: '  if (false && sameDay) return false',
    expect: '⑧ 今天已备份过 → 退出时不重复'
  },
  {
    id: '② 没到时间点就备份',
    bug: '忽略 hour：设了凌晨 3 点，白天也备份',
    file: 'main/backup/config.ts',
    old: '  return cur.getHours() >= config.hour',
    new: '  return true',
    expect: '① 跨天了但没到时间点'
  },
  {
    id: '③ 退出补备份也等时间点',
    bug: '不理会 ignoreHour：白天关机、晚上退出时永远不补',
    file: 'main/backup/config.ts',
    old: '  if (options?.ignoreHour) return true',
    new: '  if (false && options?.ignoreHour) return true',
    expect: '⑧ 退出补备份忽略时间点'
  },
  {
    id: '④ 密码明文存盘',
    bug: '不做 safeStorage 加密：谁都能读到备份密码，等于备份没加密',
    file: 'main/backup/config.ts',
    old: '      passwordCipher: this.safeStorage.encryptString(password).toString(\'base64\')',
    new: '      passwordCipher: (password as unknown as string)',
    expect: '② 配置文件里不得出现明文密码'
  },
  {
    id: '⑤ safeStorage 不可用仍保存',
    bug: '不检查可用性：把密码写进一个兼容的文件里',
    file: 'main/backup/config.ts',
    old: '    if (!this.safeStorage.isEncryptionAvailable()) {\n      throw new Error(',
    new: '    if (false) {\n      throw new Error(',
    expect: '③ safeStorage 不可用时必须拒绝保存'
  },
  {
    id: '⑥ 失败也更新 lastBackupAt',
    bug: '备份失败仍标记「今天已备份」：明天不会补，错误被永久掩盖',
    file: 'main/backup/config.ts',
    old: '      lastBackupAt: result.ok ? result.at : (stored.lastBackupAt ?? null),',
    new: '      lastBackupAt: result.at,',
    expect: '失败时不更新 lastBackupAt'
  },
  {
    id: '⑦ 滚动保留删光',
    bug: '不兜底 keep >= 1：用户设 0 时把全部备份删掉',
    file: 'main/backup/encrypted.ts',
    old: '  const actualKeep = Math.max(1, Math.floor(keep))',
    new: '  const actualKeep = Math.floor(keep)',
    expect: '⑥ keep=0 时兜底为 1'
  },
  {
    id: '⑨ 保留方向反了（删最新的）',
    bug: '排序方向反了：留下最旧的那几份，最新备份被删',
    file: 'main/backup/encrypted.ts',
    old: '    .reverse() // 新的在前',
    new: '    // 新的在后（错误）',
    expect: '⑥ 留下的是最新的 3 份'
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
      'out/verify/scripts/verify-s10-schedule.js'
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
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s10-schedule.js'])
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
