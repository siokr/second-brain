/**
 * S6 的变异测试（目前只覆盖「API key 解不开」这一块）。
 *
 * S6 早于变异测试的实践，整套没做；这里只把**这次新加的**那几条断言证明一遍，
 * 不假装覆盖了 S6 的全部。以后动 S6 的别处，记得往这里补。
 *
 * 用法：node scripts/mutate-s6.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const MUTATIONS = [
  {
    id: '① 不翻译解密失败',
    bug: '把 Chromium 原文直接抛给用户：没说清是谁的问题，也没说下一步',
    file: 'main/ai/config.ts',
    old: "    try {\n      return this.safeStorage.decryptString(Buffer.from(config.keyCipher, 'base64'))\n    } catch {\n      throw new AiKeyError(\n        'API key 解不开了：它当初是在另一台机器或另一个系统账户上加密的。' +\n          '去左下角设置里重新填一次 key 就行（旧密文会被覆盖）。'\n      )\n    }",
    new: "    return this.safeStorage.decryptString(Buffer.from(config.keyCipher, 'base64'))",
    expect: '错误提示里不能出现 Chromium 原文'
  },
  {
    id: '② 提示里不给出路',
    bug: '只说"解不开"不说"重新填一次就行"：用户卡在原地',
    file: 'main/ai/config.ts',
    old: "          '去左下角设置里重新填一次 key 就行（旧密文会被覆盖）。'",
    new: "          '请联系管理员。'",
    expect: '错误提示要给出下一步'
  },
  {
    id: '③ 用普通 Error 而不是 AiKeyError',
    bug: '丢掉独立错误码：界面没法把「解不开」和「没配」区分开做不同引导',
    file: 'main/ai/config.ts',
    old: '      throw new AiKeyError(',
    new: '      throw new Error(',
    expect: '解不开要有独立错误码'
  },
  {
    id: '④ 解不开时返回空串',
    bug: '不抛错而是返回 "": 带着空 Bearer 去发请求，报的是 401 而不是"去重填 key"',
    file: 'main/ai/config.ts',
    old: '    } catch {\n      throw new AiKeyError(',
    new: '    } catch {\n      return ""\n      throw new AiKeyError(',
    expect: '解不开时必须抛错'
  },
  {
    id: '⑤ 重填 key 不覆盖旧密文',
    bug: 'save 沿用旧 keyCipher：用户按提示重填了却永远用不了（提示在撒谎）',
    file: 'main/ai/config.ts',
    old: '      keyCipher = this.safeStorage.encryptString(payload.apiKey).toString(\'base64\')',
    new: '      keyCipher = current.keyCipher ?? this.safeStorage.encryptString(payload.apiKey).toString(\'base64\')',
    expect: '重填 key 之后'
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

function verify() {
  return run(process.execPath, [
    '--disable-warning=ExperimentalWarning',
    'out/verify/scripts/verify-s6.js'
  ])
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

    const result = verify()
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
const restored = build.ok ? verify() : build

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
