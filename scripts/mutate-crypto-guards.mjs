/**
 * 证明「加密守卫」自己有效：把 S8.1 真实犯过的错逐个放回去，守卫必须报错。
 *
 * 这是 prove-it 的要求：从来没红过的检查等于没加。
 * 每条都断言两件事：
 *   1. 放回错之后，守卫**必须**以非零退出，且报的是**预期的那条规则**
 *   2. 还原之后，守卫必须重新通过
 *
 * 用法：node scripts/mutate-crypto-guards.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const CASES = [
  {
    rule: 'KDF 必须异步',
    why: 'D31：同步 scrypt 冻结界面 307ms（实测）',
    file: 'main/crypto/kdf.ts',
    mutate(text) {
      return text.replace(
        "import { randomBytes, scrypt } from 'node:crypto'",
        "import { randomBytes, scrypt } from 'node:crypto'\nvoid scryptSync"
      )
    },
    // 用正则而非字符串，因为报错信息里带路径
    expectIn: /KDF 必须异步/
  },
  {
    rule: '加密层不依赖 Electron',
    why: '一旦 import electron，verify 就脱不了 GUI，加密层没法穷举测试',
    file: 'main/crypto/box.ts',
    mutate(text) {
      return "import { app } from 'electron'\nvoid app\n" + text
    },
    expectIn: /加密层不依赖 Electron/
  },
  {
    rule: 'KDF 参数已冻结',
    why: '改 N/r/p 让已加密数据永久解不开',
    file: 'main/crypto/kdf.ts',
    mutate(text) {
      return text.replace('N: 1 << 15', 'N: 1 << 14')
    },
    expectIn: /N = 1 << 15/
  },
  {
    rule: '密文前缀单一来源',
    why: '前缀写错一个字符 = 老数据读不出来',
    file: 'main/crypto/vault.ts',
    mutate(text) {
      return text + "\nexport const DUP_PREFIX = 'sbenc:v1:'\n"
    },
    expectIn: /前缀/
  },
  {
    rule: '加密验收含 6 条安全断言',
    why: '只写"加密再解密能还原"的话，6 种错法全绿（S8.1 真实踩过）',
    file: 'scripts/verify-s81.ts',
    mutate(text) {
      // 抹掉 ③④ 两个标记，模拟"只写了往返测试"的那种验收
      return text.replace(/③/g, '').replace(/④/g, '')
    },
    expectIn: /缺少.*③.*④|缺少/
  },
  {
    rule: 'fields 类型往返',
    why: 'String(value) 会让数字 3.8 解出来变字符串，字段表渲染静默退化（S8.1 真实错法）',
    file: 'main/crypto/fields.ts',
    mutate(text) {
      // 只替换代码行：注释里也有同一串 `JSON.stringify(value)`（解释为什么用它），
      // 用 replace 会命中注释那一处，变异等于没做。
      const lines = text.split('\n')
      const i = lines.findIndex(
        (l) => l.includes('keyAadPart(key)') && l.includes('JSON.stringify(value)')
      )
      if (i < 0) throw new Error('找不到要变异的代码行')
      lines[i] = lines[i].replace('JSON.stringify(value)', 'String(value)')
      return lines.join('\n')
    },
    expectIn: /fields 类型往返/
  },
  {
    rule: '恢复码词表已冻结',
    why: '改一个词就让所有已抄下的恢复码失效，而用户毫无察觉（抄的每个词都看着没问题）',
    file: 'main/crypto/wordlist.ts',
    mutate(text) {
      // 只换一个词，模拟「顺手优化词表」
      return text.replace("'able'", "'abled'")
    },
    expectIn: /恢复码词表已冻结/
  }
]

function runGuard() {
  try {
    const out = execFileSync(process.execPath, [resolve(ROOT, 'scripts/check-crypto-guards.mjs')], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'pipe'
    })
    return { ok: true, out }
  } catch (err) {
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

let allGood = true
const summary = []

for (const c of CASES) {
  const path = join(ROOT, c.file)
  const original = readFileSync(path, 'utf8')
  const backup = `${path}.guardbak`
  copyFileSync(path, backup)

  try {
    writeFileSync(path, c.mutate(original), 'utf8')
    const r = runGuard()

    if (r.ok) {
      console.log(`✗ ${c.rule}：放回错之后守卫仍然通过 —— 这条规则是假的`)
      console.log(`   （${c.why}）`)
      allGood = false
      summary.push({ rule: c.rule, verdict: '仍然通过（假规则）' })
      continue
    }

    if (!c.expectIn.test(r.out)) {
      const line = r.out.split('\n').find((l) => l.startsWith('✗')) ?? ''
      console.log(`? ${c.rule}：报错了，但不是这条规则：${line.trim()}`)
      allGood = false
      summary.push({ rule: c.rule, verdict: '报在别的规则上' })
      continue
    }

    console.log(`✓ ${c.rule}：如期报错 — ${c.why}`)
    const detail = r.out.split('\n').filter((l) => l.includes('→') || l.startsWith('✗')).slice(0, 2)
    for (const d of detail) console.log(`   ${d.trim()}`)
    summary.push({ rule: c.rule, verdict: '如期报错' })
  } finally {
    copyFileSync(backup, path)
    try {
      execFileSync(process.execPath, ['-e', `require('node:fs').unlinkSync(${JSON.stringify(backup)})`], { cwd: ROOT })
    } catch {
      /* 备份删不掉不影响结论 */
    }
  }
}

console.log('\n' + '─'.repeat(64))
for (const s of summary) console.log(`${s.verdict.padEnd(22)} ${s.rule}`)
console.log('─'.repeat(64))

// 还原后必须重新全绿
const restored = runGuard()
if (!restored.ok) {
  console.log('✗ 还原后守卫仍未通过，源码可能没恢复干净')
  process.exitCode = 1
} else if (!allGood) {
  console.log('❌ 守卫自检：有规则没被证明有效')
  process.exitCode = 1
} else {
  console.log(`✅ 守卫自检：${CASES.length} 条规则全部如期报错，还原后全绿`)
  console.log(restored.out.trim().split('\n').pop())
}
