/**
 * S8.1 变异测试：把「安全但错」的 bug 逐个放回去，确认断言真的会红。
 *
 * 为什么必须做：S4.6 的 `roles:stats` 断言第一版拿被测实现自己当基准，
 * 两种错法互相印证，永远是绿的。加密尤其容易写这种自证式测试——
 * 「加密再解密能还原」在 nonce 复用、AAD 缺失、库里存明文时全都绿。
 *
 * 用法：node scripts/mutate-s81.mjs
 * 每条变异：改源码 → 编译 → 跑 verify-s81 → 必须失败 → 还原。
 * 全部「如期变红」才算通过。**任何一个变异仍然全绿，说明那条断言是假的。**
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 每条变异：file + old + new + expect（期望在输出里看到的断言文案片段）
 * expect 用断言自己的中文文案，能直接对上「是哪条断言抓住了它」。
 */
const MUTATIONS = [
  {
    id: '① nonce 复用',
    bug: 'encrypt 用固定 iv（每次加密同一明文得到同一密文）',
    file: 'main/crypto/box.ts',
    old: [
      "  const iv = randomBytes(IV_BYTES)",
      "  const cipher = createCipheriv(ALGO, key, iv)",
      "  cipher.setAAD(aad)",
      "  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])"
    ].join('\n'),
    new: [
      "  const iv = Buffer.alloc(IV_BYTES, 7)",
      "  const cipher = createCipheriv(ALGO, key, iv)",
      "  cipher.setAAD(aad)",
      "  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])"
    ].join('\n'),
    expect: '抓 nonce 复用'
  },
  {
    id: '② 只做 base64',
    bug: 'sealText 不真加密，只把明文 base64 并加前缀',
    file: 'main/crypto/box.ts',
    old: "export function sealText(key: Buffer, plain: string, aad: Buffer): string {\n  assertKey(key)",
    new: "export function sealText(key: Buffer, plain: string, aad: Buffer): string {\n  assertKey(key)\n  void openText\n  if (plain) return SEALED_PREFIX + Buffer.from(plain, 'utf8').toString('base64')",
    expect: 'base64 解开后也不得出现明文'
  },
  {
    id: '③ AAD 不含位置',
    bug: 'fieldAad 忽略入参，永远返回同一个常量（密文挪到哪都解得开）',
    file: 'main/crypto/box.ts',
    old: "export function fieldAad(parts: readonly string[]): Buffer {\n  const chunks: Buffer[] = []",
    new: "export function fieldAad(parts: readonly string[]): Buffer {\n  if (parts.length >= 0) return Buffer.from('fixed-aad', 'utf8')\n  const chunks: Buffer[] = []",
    expect: '挪到别的 entryId 下必须解不开'
  },
  {
    id: '④ 无认证容错',
    bug: '认证失败时「容错」回退到 CTR 返回乱码，而不是报错',
    file: 'main/crypto/box.ts',
    firstOnly: true,
    old: [
      "    const decipher = createDecipheriv(ALGO, key, iv)",
      "    decipher.setAAD(aad)",
      "    decipher.setAuthTag(tag)",
      "    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')"
    ].join('\n'),
    new: [
      "    try {",
      "      const decipher = createDecipheriv(ALGO, key, iv)",
      "      decipher.setAAD(aad)",
      "      decipher.setAuthTag(tag)",
      "      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')",
      "    } catch {",
      "      const lenient = createDecipheriv('aes-256-ctr', key, raw.subarray(0, 16))",
      "      void tag; void aad",
      "      return Buffer.concat([lenient.update(body)]).toString('utf8')",
      "    }"
    ].join('\n'),
    expect: '改密文的密文体必须报错'
  },
  {
    id: '⑤ 不校验密码',
    bug: 'verifyCheckBlock 直接 return（错密码不报错，往下解出乱码）',
    file: 'main/crypto/keys.ts',
    old: "export function verifyCheckBlock(masterKey: Buffer, block: string): void {\n  let plain: Buffer",
    new: "export function verifyCheckBlock(masterKey: Buffer, block: string): void {\n  if (masterKey.length >= 0 && block.length >= 0) return\n  let plain: Buffer",
    expect: '错主密码必须被校验块拦住'
  },
  {
    id: '⑥ 库里存明文',
    bug: 'Vault.sealField 直接返回明文（加密只在别处做）',
    file: 'main/crypto/vault.ts',
    old: "    const key = this.ensureBranchKey(branchId)\n    return sealText(key, plain, fieldAad([branchId, entryId, field]))",
    new: "    const key = this.ensureBranchKey(branchId)\n    if (plain && key) return plain\n    return sealText(key, plain, fieldAad([branchId, entryId, field]))",
    expect: '库里直查不得出现正文原文'
  },
  {
    id: '⑦ 同步 KDF',
    bug: 'deriveKey 用 scryptSync 阻塞事件循环（D31 禁止）',
    file: 'main/crypto/kdf.ts',
    old: "import { randomBytes, scrypt } from 'node:crypto'",
    new: "import { randomBytes, scrypt, scryptSync } from 'node:crypto'",
    expect: 'KDF 期间事件循环应继续运行',
    extraEdit: {
      old: '  return new Promise<Buffer>((resolve, reject) => {',
      new: [
        '  if (password || salt) return Promise.resolve(scryptSync(normalized, salt, KDF.keyLen, { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: KDF.maxmem }))',
        '  return new Promise<Buffer>((resolve, reject) => {'
      ].join('\n')
    }
  },
  {
    id: '⑧ 类型退化',
    bug: '解密侧忘了 JSON.parse，直接把解出的文本返回：数字 3.8 变成字符串',
    file: 'main/crypto/fields.ts',
    firstOnly: true,
    old: "  let parsed: unknown\n  try {\n    parsed = JSON.parse(plain)\n  } catch {",
    new: "  let parsed: unknown = plain\n  try {\n    if (plain.length < 0) parsed = JSON.parse(plain)\n  } catch {",
    expect: '解回来与原始对象完全一致'
  },
  {
    id: '⑨ 不幂等（二次密封）',
    bug: '去掉「已是密文就原样返回」：迁移跑两遍就套两层，解密只解一层',
    file: 'main/crypto/fields.ts',
    old: "  if (typeof value === 'string' && isSealed(value)) return value\n",
    new: '',
    expect: '已经是密文的值再密封一次'
  },
  {
    id: '⑩ AAD 不含字段名',
    bug: 'keyAadPart 忽略 key：所有字段共用同一个 AAD，密文可在字段间挪用',
    file: 'main/crypto/fields.ts',
    old: '  return `fields.${key}`',
    new: "  void key; return 'fields'",
    expect: '把 ldl 的密文当 systolic 解必须失败'
  },
  {
    id: '⑪ 静默吞损坏',
    bug: 'JSON.parse 失败返回 null 而不是抛错（字段表显示空格子，用户以为数据丢了）',
    file: 'main/crypto/fields.ts',
    old: "    throw new VaultError('BAD_FORMAT', `字段「${key}」解密后的内容不是合法数据，可能已损坏。`)",
    new: '    void VaultError; return null as never',
    expect: '解密后不是合法数据必须报错'
  }
]

function run(cmd, args) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new Error(
        `找不到可执行文件 ${cmd}。在 Windows 上 npx 是 npx.cmd，execFileSync 不加 shell 会 ENOENT；` +
          '本脚本因此统一走 node 直接调本地入口。'
      )
    }
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

/** 编译：直接 node 调本地 tsc，绕开 .cmd 的 shell 依赖 */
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

  let mutated = m.firstOnly ? original.replace(m.old, () => m.new) : original.split(m.old).join(m.new)
  if (m.extraEdit) mutated = mutated.replace(m.extraEdit.old, m.extraEdit.new)

  writeFileSync(path, mutated, 'utf8')
  try {
    const build = compile()
    if (!build.ok) {
      console.log(`⚠ ${m.id}：变异后编译失败，这不是有效证据`)
      const first = build.out.split('\n').find((l) => l.includes('error')) ?? ''
      console.log(`   ${first}`)
      allGood = false
      summary.push({ id: m.id, verdict: '编译失败（无效变异）' })
      continue
    }

    const result = run(process.execPath, [
      '--disable-warning=ExperimentalWarning',
      'out/verify/scripts/verify-s81.js'
    ])
    if (result.ok) {
      console.log(`✗ ${m.id}：放回 bug 后仍然全绿 —— 这条断言是假的`)
      allGood = false
      summary.push({ id: m.id, verdict: '仍然全绿（假断言）' })
    } else if (!result.out.includes(m.expect)) {
      console.log(`? ${m.id}：变红了，但不是预期的那条断言`)
      const line = result.out.split('\n').find((l) => l.includes('断言失败')) ?? ''
      console.log(`   实际红在：${line.trim()}`)
      summary.push({ id: m.id, verdict: '红在别的断言上' })
      allGood = false
    } else {
      const line = result.out.split('\n').find((l) => l.includes('断言失败')) ?? ''
      console.log(`✓ ${m.id}：如期变红 — ${m.bug}`)
      console.log(`   ${line.trim()}`)
      summary.push({ id: m.id, verdict: '如期变红' })
    }
  } finally {
    writeFileSync(path, original, 'utf8')
  }
}

// 还原后必须重新全绿，否则说明还原没做干净
const build = compile()
const restored = build.ok
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s81.js'])
  : build

console.log('\n' + '─'.repeat(60))
for (const s of summary) console.log(`${s.verdict.padEnd(20)} ${s.id}`)
console.log('─'.repeat(60))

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
