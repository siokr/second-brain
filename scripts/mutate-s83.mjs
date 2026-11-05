/**
 * S8.3 变异测试：把会话安全的典型错法逐个放回去，确认断言真的会红。
 *
 * 这个切片的错法有一个共同特点：**功能看起来完全正常**。
 * 会话能存能取、界面能解锁——只有「该失效的时候没失效」，
 * 而那正是安全性的全部。所以每条变异都对应一种「安静地不安全」。
 *
 * 用法：node scripts/mutate-s83.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const MUTATIONS = [
  {
    id: '① 过期不失效',
    bug: 'restore() 不检查 expiresAt：会话永不过期，30 天的承诺是假的',
    file: 'main/vault/session.ts',
    old: `    if (stored.expiresAt <= now) {
      await this.clear()
      return null
    }`,
    new: `    if (false && stored.expiresAt <= now) {
      await this.clear()
      return null
    }`,
    expect: '过期后 restore() 必须返回 null'
  },
  {
    id: '② 过期只返回 null 但不删文件',
    bug: '过期后不清文件：用户以为过期了，下次却能直接解开',
    file: 'main/vault/session.ts',
    old: `    if (stored.expiresAt <= now) {
      await this.clear()
      return null
    }`,
    new: `    if (stored.expiresAt <= now) {
      return null
    }`,
    expect: '过期的会话文件必须被删掉'
  },
  {
    id: '③ 锁定只清内存不删文件',
    bug: 'clear() 变成空操作：点了「立即锁定」，重开应用又自动解开（假锁定）',
    file: 'main/vault/session.ts',
    old: `  async clear(): Promise<void> {
    await unlink(this.file).catch(() => undefined)
  }`,
    new: `  async clear(): Promise<void> {
    void unlink
  }`,
    expect: 'clear() 后会话文件必须不存在'
  },
  {
    id: '④ safeStorage 不可用时仍写明文',
    bug: '不检查 isEncryptionAvailable，把主密钥明文写盘',
    file: 'main/vault/session.ts',
    old: `    if (!this.safeStorage.isEncryptionAvailable()) {
      // 宁可让用户每次输密码，也不把主密钥明文写盘
      throw new Error('系统安全存储不可用（safeStorage），无法启用 30 天免密。请每次输入主密码。')
    }`,
    new: `    if (false) {
      throw new Error('unreachable')
    }`,
    expect: 'safeStorage 不可用时必须拒绝保存'
  },
  {
    id: '⑤ 解不开时不清文件',
    bug: '换机器后解不开但不删文件：每次启动都白试一次，且文件里的密文一直留着',
    file: 'main/vault/session.ts',
    old: `    } catch {
      // 解不开 = 换了机器/用户，或文件被篡改。删掉重来
      await this.clear()
      return null
    }`,
    new: `    } catch {
      return null
    }`,
    expect: '解不开的会话文件必须删掉'
  },
  {
    id: '⑥ 损坏文件让启动崩溃',
    bug: 'JSON 解析失败时直接抛错：应用启动路径抛异常 = 打不开窗口',
    file: 'main/vault/session.ts',
    old: `    } catch {
      // 文件坏了：删掉，当作没有会话。不抛错——启动时抛错会挡住整个应用
      await this.clear()
      return null
    }`,
    new: `    } catch (err) {
      throw err
    }`,
    expect: '损坏的会话文件不能让 restore() 抛错'
  },
  {
    id: '⑦ 明文存主密钥',
    bug: '不做 safeStorage 加密，直接把 base64 主密钥写进文件',
    file: 'main/vault/session.ts',
    old: `      keyCipher: this.safeStorage
        .encryptString(Buffer.from(masterKey).toString('base64'))
        .toString('base64'),`,
    new: `      keyCipher: Buffer.from(masterKey).toString('base64'),`,
    expect: '会话文件里不得出现主密钥的 base64'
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
      'out/verify/scripts/verify-s83.js'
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
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s83.js'])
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
