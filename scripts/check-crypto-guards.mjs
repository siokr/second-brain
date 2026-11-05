/**
 * 加密层静态守卫（S8.1 的错，拦在这里）。
 *
 * 为什么需要它：S8.1 交差时抓出的 4 个问题里，3 个是**测试自己**的缺陷——
 * 越界写入被静默忽略、断言排序让它永远跑不到、变异体编译不过却当成"变红了"。
 * 这类错没有任何报错，只会产出一个假的绿灯。所以能静态拦的一律静态拦。
 *
 * 每条规则都对应一次真实踩坑，报错信息直接写「该改用什么」，
 * 不写「违反了规则 X」——下一个 agent 看到报错就能改。
 *
 * 用法：node scripts/check-crypto-guards.mjs
 * 退出码 0 = 通过；1 = 有违规。
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CRYPTO = join(ROOT, 'main/crypto')
const SCRIPTS = join(ROOT, 'scripts')

const failures = []
const checks = []
const fail = (rule, file, detail) => failures.push({ rule, file, detail })
const pass = (rule, detail) => checks.push({ rule, detail })

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.(ts|mjs)$/.test(entry)) out.push(full)
  }
  return out
}

const rel = (f) => relative(ROOT, f).replace(/\\/g, '/')
const cryptoFiles = walk(CRYPTO)

/** 剥掉注释，避免把注释里提到的词当成违规 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/[^\n]*/gm, '')
}

/* ── 规则 1：禁用 scryptSync（D31 的硬约束）─────────────────
 * 实测 N=2^15,p=3 同步版 307 ms 且冻结界面；回调版同期事件循环 tick 11 次。
 * 这条不是偏好，是"用了就会卡住窗口"。
 *
 * 注意：匹配的是**标识符**而不是「调用」。第一版只匹配 `scryptSync(` 与
 * `import { scryptSync }`，守卫自检时用 `void scryptSync` 就蒙混过去了——
 * 规则写得比实际松，等于没写。
 */
{
  const hits = []
  for (const file of cryptoFiles) {
    const stripped = stripComments(readFileSync(file, 'utf8'))
    if (/\bscryptSync\b/.test(stripped)) hits.push(rel(file))
  }
  if (hits.length === 0) pass('KDF 必须异步', 'main/crypto 下没有 scryptSync')
  else
    for (const f of hits)
      fail('KDF 必须异步', f, '改用 deriveKey()（main/crypto/kdf.ts，回调版 scrypt）。同步版会冻结界面 307ms。')
}

/* ── 规则 2：main/crypto 不许 import electron ────────────────
 * 一旦引入 electron，verify-s8x 就不能脱离 GUI 跑，
 * 加密这种"必须能穷举测试"的代码会退化成只能手点。
 */
{
  const hits = []
  for (const file of cryptoFiles) {
    const stripped = stripComments(readFileSync(file, 'utf8'))
    if (/from\s+['"]electron['"]/.test(stripped)) hits.push(rel(file))
  }
  if (hits.length === 0) pass('加密层不依赖 Electron', 'main/crypto 下没有 import electron（脚本可脱 GUI 跑）')
  else
    for (const f of hits)
      fail('加密层不依赖 Electron', f, '把 electron 依赖挪到 main/ipc/ 层；main/crypto 只吃 Node 内置模块')
}

/* ── 规则 3：KDF 参数已冻结 ──────────────────────────────────
 * 一旦有真实数据，改 N/r/p 会让已加密的内容解不开。
 * 只允许在 kdf.ts 里定义，且必须是 D31 的那组值。
 */
{
  const kdfFile = join(CRYPTO, 'kdf.ts')
  const text = readFileSync(kdfFile, 'utf8')
  const expected = [
    [/N:\s*1\s*<<\s*15/, 'N = 1 << 15（2^15 = 32768）'],
    [/r:\s*8\b/, 'r = 8'],
    [/p:\s*3\b/, 'p = 3'],
    [/keyLen:\s*32\b/, 'keyLen = 32（AES-256）']
  ]
  const bad = expected.filter(([re]) => !re.test(text)).map(([, label]) => label)
  if (bad.length === 0) pass('KDF 参数已冻结', 'N=2^15 / r=8 / p=3 / keyLen=32（D31）')
  else
    fail(
      'KDF 参数已冻结',
      'main/crypto/kdf.ts',
      `缺少或改动了：${bad.join('、')}。改这几个值会让已加密数据永久解不开；要换参数只能新开 v2 前缀并写迁移。`
    )

  /* 参数也不许出现在别处（第二处定义 = 两套参数，迟早不一致） */
  const others = cryptoFiles.filter((f) => f !== kdfFile)
  const dupes = []
  for (const file of others) {
    const t = readFileSync(file, 'utf8')
    if (/N:\s*(1\s*<<\s*15|32768)/.test(t) && /r:\s*8\b/.test(t)) dupes.push(rel(file))
  }
  if (dupes.length === 0) pass('KDF 参数单一来源', '只有 kdf.ts 定义 KDF 常量')
  else
    for (const f of dupes)
      fail('KDF 参数单一来源', f, '改 kdf.ts 的 KDF 常量，不要在这里复制一份参数')
}

/* ── 规则 4：密文前缀只有一个来源 ────────────────────────────
 * 前缀写错一个字符 = 老数据读不出来。必须只有 box.ts 定义一次。
 */
{
  const hits = []
  for (const file of cryptoFiles) {
    const text = stripComments(readFileSync(file, 'utf8'))
    const matches = text.match(/['"]sbenc:v\d+:/g) ?? []
    // box.ts 里允许出现一次（定义），其它文件出现即重复定义
    const allowed = rel(file) === 'main/crypto/box.ts' ? 1 : 0
    if (matches.length > allowed) hits.push({ file: rel(file), n: matches.length, allowed })
  }
  if (hits.length === 0) pass('密文前缀单一来源', "只有 box.ts 定义 'sbenc:v1:'")
  else
    for (const h of hits)
      fail(
        '密文前缀单一来源',
        `${h.file}（出现 ${h.n} 次，允许 ${h.allowed} 次）`,
        "从 box.ts 导入 SEALED_PREFIX / isSealed()，不要自己写前缀字面量"
      )
}

/* ── 规则 5：加密验收必须含 6 条「安全但错」断言 ──────────
 * 「加密再解密能还原」在 nonce 复用、AAD 缺失、库里存明文时**全都绿**。
 * 它只能当配角，主角必须是那 6 条。
 * 判据：verify-s8x.ts 里必须出现 ① 到 ⑥ 标记，缺一个就报。
 */
{
  const verifyFiles = readdirSync(SCRIPTS).filter((f) => /^verify-s8\d*\.ts$/.test(f))
  const targets = verifyFiles.filter((f) => f !== 'verify-s80.ts') // 备份切片，不涉及加密断言
  if (targets.length === 0) {
    pass('加密验收含 6 条安全断言', '没有 S8 加密验收脚本（尚未开始）')
  } else {
    for (const name of targets) {
      const text = readFileSync(join(SCRIPTS, name), 'utf8')
      const missing = ['①', '②', '③', '④', '⑤', '⑥'].filter((mark) => !text.includes(mark))
      if (missing.length === 0) {
        pass('加密验收含 6 条安全断言', `${name}：①—⑥ 齐全`)
      } else {
        fail(
          '加密验收含 6 条安全断言',
          `scripts/${name}`,
          `缺少 ${missing.join(' ')}。D31 要求：nonce 不复用 / 密文无明文残留 / AAD 挪位解不开 / 字节篡改报错 / 错密码明确报错 / 库内直查无原文。` +
            '只写"加密再解密能还原"等于没测——那 6 种错法在往返测试下全是绿的。'
        )
      }
    }
  }
}

/* ── 规则 6：fields 按 key 密封的类型往返不能退化 ──────────
 * S8.1 定了「按 key 密封」（D31 补充）。`FieldValue` 是
 * `string | number | boolean | null`，密封时写 JSON.stringify、
 * 解开时 JSON.parse，类型才原样回来。
 *
 * 一旦有人把 JSON.stringify 改成 String(value)（看起来更「直白」），
 * 数字 3.8 解出来变成字符串 "3.8"，字段表里 type=number 的格子会变文本框，
 * 按数值排序也跟着坏——而且**不报任何错**，只是类型悄悄退化。
 *
 * 所以这里静态钉住三件事：写用 JSON.stringify、读用 JSON.parse、
 * 写入前判断「已是密文就跳过」（否则迁移跑两遍套两层）。
 */
{
  const fieldsFile = join(CRYPTO, 'fields.ts')
  // 必须剥注释：本文档自己的注释里就写着 `JSON.stringify(value)`（解释为什么用它），
  // 不剥的话规则永远匹配到注释那一行，真实的代码写错了也照样绿。
  // 第一版就是踩了这个坑——和规则 1 第一版同类。
  const text = stripComments(readFileSync(fieldsFile, 'utf8'))
  const rules = [
    [/JSON\.stringify\(value\)/, '密封用 JSON.stringify（不是 String(value)，否则数字会变字符串）'],
    [/JSON\.parse\(plain\)/, '解开用 JSON.parse（否则类型退化，字段表渲染会坏）'],
    [/isSealed\(value\)\)\s*return\s+value/, '已是密文就原样返回（否则迁移跑两遍套两层）']
  ]
  const missing = rules.filter(([re]) => !re.test(text)).map(([, label]) => label)
  if (missing.length === 0) pass('fields 类型往返', 'JSON.stringify 写 / JSON.parse 读 / 幂等跳过')
  else
    fail(
      'fields 类型往返',
      'main/crypto/fields.ts',
      `缺少：${missing.join('；')}。FieldValue 有 number/boolean/null，只有 JSON 能无损往返。`
    )
}

/* ── 规则 7：恢复码词表已冻结 ────────────────────────────
 * 一旦有用户抄下恢复码，改词表（换词/改顺序/加减词）会让**所有**已抄的
 * 恢复码同时失效，而用户完全无从察觉——他抄的每个词都"看着没问题"。
 *
 * 实测手段：把词表算个指纹（词序列的 sha256），写进本文件冻结。
 * 改词表就必须同时改这个指纹，等于强制一次「我知道这会作废所有恢复码」的确认。
 * 这不是防外人，是防未来的自己顺手"优化词表"。
 */
{
  const wordsFile = join(CRYPTO, 'wordlist.ts')
  const text = readFileSync(wordsFile, 'utf8')

  /* 从源码里抠出 WORDS 数组里的字符串字面量（按出现顺序） */
  /* 注意：'export const WORDS: readonly string[] = [' 里有一个 ']'（类型声明），
   * 直接 indexOf(']') 会切在类型上、得到空数组。所以先定位数组起始的 '['。 */
  const declStart = text.indexOf('export const WORDS')
  const arrStart = text.indexOf('[', text.indexOf('=', declStart))
  const arrEnd = text.indexOf(']', arrStart)
  const body = text.slice(arrStart, arrEnd)
  const words = [...body.matchAll(/'([a-z]+)'/g)].map((m) => m[1])

  const frozen = 'RECOVERY_WORDLIST_FROZEN'
  const fingerprint = createHash('sha256').update(words.join(' ')).digest('hex').slice(0, 16)

  /* 词表结构约束：256 个、无重复、3–8 位、26 个首字母都覆盖 */
  const structural = []
  if (words.length !== 256) structural.push(`词数 ${words.length}（必须 256）`)
  if (new Set(words).size !== words.length) structural.push('有重复词')
  const badAlphabet = words.filter((w) => !/^[a-z]{3,8}$/.test(w))
  if (badAlphabet.length > 0) structural.push(`不合规：${badAlphabet.join(',')}`)
  const initials = new Set(words.map((w) => w[0]))
  if (initials.size !== 26) structural.push(`只覆盖 ${initials.size} 个首字母`)

  if (structural.length > 0) {
    fail('恢复码词表', 'main/crypto/wordlist.ts', `结构不合规：${structural.join('；')}`)
  } else {
    pass('恢复码词表结构', `256 个词 / 无重复 / 3–8 位 / 26 个首字母全覆盖`)
  }

  /* 指纹冻结：改词表必须显式更新这里。
   * 同时接受 `=` 与 `:` 两种写法——只认一种会让规则自己假红。 */
  const declared = text.match(/RECOVERY_WORDLIST_FROZEN\s*[=:]\s*'([0-9a-f]+)'/)
  if (!declared) {
    fail(
      '恢复码词表已冻结',
      'main/crypto/wordlist.ts',
      `缺少冻结指纹。当前指纹是 '${fingerprint}'，请加一行 RECOVERY_WORDLIST_FROZEN = '${fingerprint}'。`
    )
  } else if (declared[1] !== fingerprint) {
    fail(
      '恢复码词表已冻结',
      'main/crypto/wordlist.ts',
      `词表变了（指纹 ${declared[1]} → ${fingerprint}）。**这会让所有已抄下的恢复码全部失效**。` +
        '如果确实要改，必须同时更新指纹，并在决策记录里写明原因与迁移方案（用户需要重新抄一份）。'
    )
  } else {
    pass('恢复码词表已冻结', `指纹 ${fingerprint} 未变`)
  }
}

/* ── 输出 ──────────────────────────────────────────────── */
console.log(`检查文件：${cryptoFiles.length} 个（main/crypto）\n`)
for (const c of checks) console.log(`✓ ${c.rule} — ${c.detail}`)
if (failures.length) {
  console.log('')
  for (const f of failures) {
    console.log(`✗ ${f.rule}`)
    console.log(`    ${f.file}`)
    console.log(`    → ${f.detail}`)
  }
  console.log(`\n❌ 加密守卫：${failures.length} 处违规`)
  process.exitCode = 1
} else {
  console.log(`\n✅ 加密守卫：${checks.length} 条规则全部通过`)
}
