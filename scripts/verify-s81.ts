/**
 * S8.1 验收：密钥派生 + 字段密封 + 密钥链。
 *
 * 判据来自 D31 与 AGENTS §2：**「跑得通但不安全」的 6 种写法必须被抓住**。
 * 所以这里没有「加密后再解密能还原」这种自己跟自己玩的断言当主角——
 * 那种断言在 nonce 复用、AAD 缺失、明文残留时**同样会绿**。
 *
 * 主角是这 6 条：
 *   ① 同一明文两次加密密文必须不同      → 抓 nonce 复用
 *   ② 密文里不许出现明文子串            → 抓「只做了 base64」
 *   ③ 密文挪到别的 entryId 下必须解不开  → 抓 AAD 没含位置
 *   ④ 改密文任意一个字节必须报错        → 抓「没用 AEAD」
 *   ⑤ 错密码必须明确报错，不能返回乱码   → 抓「没校验就往下解」
 *   ⑥ 解锁后从库里直查不到原文          → 抓「加密只在界面层」
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import type { FieldValue } from '../shared/domain'
import { Vault, VaultError, describeVaultError, isSealed, SEALED_PREFIX } from '../main/crypto/vault'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import { countSealed, openFieldValue, openFields, sealFieldValue, sealFields } from '../main/crypto/fields'
import { VaultStore } from '../main/crypto/store'
import { KDF, deriveKey, newSalt } from '../main/crypto/kdf'
import {
  fieldAad,
  openBytes,
  openText,
  sealBytes,
  sealText
} from '../main/crypto/box'
import {
  BRANCH_KEY_BYTES,
  makeCheckBlock,
  newBranchKey,
  unwrapBranchKey,
  verifyCheckBlock,
  wrapBranchKey
} from '../main/crypto/keys'

let checks = 0

function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

/** 断言会抛错，并返回那个错误，供后续检查错误码 */
function throws(fn: () => unknown, message: string): unknown {
  let caught: unknown = null
  try {
    fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
  return caught
}

async function rejects(fn: () => Promise<unknown>, message: string): Promise<unknown> {
  let caught: unknown = null
  try {
    await fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
  return caught
}

/**
 * 把密文里第 `index` 个字节（从 0 数，iv 在前）翻掉。
 *
 * **它自己会证明真的改了**：Buffer 的越界写入是被静默忽略的，
 * 曾经写成 `flipByte(sealed, sealed.length)`（拿 base64 长度当偏移），
 * 结果密文一个字都没变，那条「改 iv 必须报错」的断言于是测了个寂寞。
 * 所以这里越界直接抛错，且写完核对字节确实变了。
 */
function flipByte(sealed: string, index: number): string {
  const raw = Buffer.from(sealed.slice(SEALED_PREFIX.length), 'base64')
  if (index < 0 || index >= raw.length) {
    throw new Error(`flipByte 越界：index=${index}，密文只有 ${raw.length} 字节`)
  }
  const before = raw[index]
  raw[index] ^= 0x01
  if (raw[index] === before) throw new Error(`flipByte 没改动任何字节：index=${index}`)
  return SEALED_PREFIX + raw.toString('base64')
}

/** 翻转密文里距末尾第 n 个字节（n 从 1 数） */
function flipFromEnd(sealed: string, n: number): string {
  const raw = Buffer.from(sealed.slice(SEALED_PREFIX.length), 'base64')
  return flipByte(sealed, raw.length - n)
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s81-'))
  const dbPath = join(dir, 'second-brain.db')

  /* S8.4 起加密分支里的条目由仓储自己密封。S8.1 里既有仓储写入、
   * 也有手工 vault.sealField，两边必须共用同一套密钥——
   * 用真 Vault 的懒适配器（而不是快速替身），否则手工密封用真密钥、
   * 仓储用测试密钥，互相解不开，测试会以一种很难懂的方式红。 */
  let vault: Vault | null = null
  const app = openAppDatabase(dbPath, { crypto: lazyEntryCrypto(() => vault) })

  const role = app.repos.roles.create({ name: 'gamer' })
  const plainBranch = app.repos.branches.create({ roleId: role.id, name: '游戏' })
  const secretBranch = app.repos.branches.create({
    roleId: role.id,
    name: '体检',
    securityOverride: 'encrypted'
  })

  /* ── 1.	KDF 参数与实测行为 ─────────────────────────────────
   * maxmem 必须显式给：默认 32 MB 正好卡在 N=2^15,r=8 的临界点，
   * 不带会直接抛 ERR_CRYPTO_INVALID_SCRYPT_PARAMS（踩过一次）。
   */
  {
    equal(KDF.N, 32768, 'KDF 参数 N = 2^15（D31）')
    equal(KDF.r, 8, 'KDF 参数 r = 8')
    equal(KDF.p, 3, 'KDF 参数 p = 3')
    equal(KDF.keyLen, 32, '主密钥 32 字节 = AES-256')
    assert(KDF.maxmem >= 128 * KDF.N * KDF.r, 'maxmem 至少覆盖 128*N*r（默认 32MB 不够）')

    const salt = newSalt()
    equal(salt.length, 16, 'salt 16 字节')

    const k1 = await deriveKey('正确的马 battery', salt)
    const k2 = await deriveKey('正确的马 battery', salt)
    equal(k1.length, 32, '派生出的主密钥 32 字节')
    assert(k1.equals(k2), '同一密码+同一 salt 派生结果稳定（否则永远解不开）')

    const other = await deriveKey('正确的马 battery', newSalt())
    assert(!k1.equals(other), '换 salt 派生结果不同（防彩虹表）')

    const wrongPw = await deriveKey('错的马 battery', salt)
    assert(!k1.equals(wrongPw), '换密码派生结果不同')

    /* NFC 归一化：同一个词的不同码点序列必须派生出同一把密钥，
     * 否则「明明输对了却解不开」，且几乎无法排查。 */
    const composed = 'café' // e + ́ 组合成单码点
    const decomposed = 'cafe\u0301' // e + 组合尖音符
    const nfc1 = await deriveKey(composed, salt)
    const nfc2 = await deriveKey(decomposed, salt)
    assert(nfc1.equals(nfc2), '密码先做 NFC 归一化（不同输入法输同一个词要能解开）')
  }

  /* ── 2.	异步 KDF 不冻结事件循环 ───────────────────────────
   * D31 说同步版 307 ms 冻结界面。这里不量墙钟（CI 机器差异大），
   * 而是量「等密钥的这段时间里，事件循环有没有继续跑」——
   * 同步实现下这个计数必然是 0。
   */
  {
    const salt = newSalt()
    let ticks = 0
    const timer = setInterval(() => {
      ticks += 1
    }, 5)
    const started = Date.now()
    await deriveKey('冻结测试', salt)
    const elapsed = Date.now() - started
    clearInterval(timer)
    assert(ticks > 0, `KDF 期间事件循环应继续运行（实测 tick ${ticks} 次，耗时 ${elapsed}ms）`)
  }

  /* ── 3.	密文格式与「明文/密文共存」 ────────────────────── */
  {
    const key = newBranchKey()
    equal(key.length, BRANCH_KEY_BYTES, '分支密钥 32 字节')
    const aad = fieldAad(['b1', 'e1', 'body_md'])

    const plain = '我的体检报告：血压 118/76'
    const sealed = sealText(key, plain, aad)
    assert(isSealed(sealed), '密文带 sbenc:v1: 前缀')
    assert(!isSealed(plain), '明文不带前缀（读库时靠它分流）')

    /* 残留检查必须在往返测试**之前**：
     * 否则「只做 base64」这种错法会先在 openText 里抛格式错误，
     * 这几条断言永远跑不到——那它们就是没写。 */
    assert(!sealed.includes('血压'), '密文里不得出现明文子串（抓「只做了 base64」）')
    assert(
      !Buffer.from(sealed.slice(SEALED_PREFIX.length), 'base64').toString('utf8').includes('血压'),
      'base64 解开后也不得出现明文（真正加密了，不是编码）'
    )

    // 反向自检：确认真加密时这两条断言不是「永远为真」
    equal(openText(key, sealed, aad), plain, '同一把密钥能解开')
  }

  /* ── 4.	① nonce 不复用：同一明文两次加密，密文必须不同 ──
   * 这是 D31 六条里的第一条。nonce 复用会让攻击者从两个密文的异或里还原明文，
   * 而「加密再解密能还原」的测试对 nonce 复用**完全无感**。
   */
  {
    const key = newBranchKey()
    const aad = fieldAad(['b1', 'e1', 'body_md'])
    const a = sealText(key, '一模一样的内容', aad)
    const b = sealText(key, '一模一样的内容', aad)
    assert(a !== b, '① 同一明文两次加密密文必须不同（抓 nonce 复用）')
    equal(openText(key, a, aad), openText(key, b, aad), '两条密文解出来仍是同一明文')

    // 大样本：12 字节随机 iv，1000 次重复概率应远低于 2^-96
    const seen = new Set<string>()
    for (let i = 0; i < 1000; i += 1) seen.add(sealText(key, 'x', aad))
    equal(seen.size, 1000, '1000 次加密得到 1000 个不同密文（iv 空间足够）')
  }

  /* ── 5.	④ 字节篡改必须被发现 ────────────────────────────
   * 抓「用了 AES-CTR / 自己写的 XOR」这类无认证的错法。
   * 落盘布局：iv(0..11) | tag(12..27) | body(28..)，三处各改一次。
   */
  {
    const key = newBranchKey()
    const aad = fieldAad(['b1', 'e1', 'body_md'])
    const sealed = sealText(key, '这段话不能被改', aad)

    // 密文体部（最后一个字节一定在 body 里）
    const body = throws(() => openText(key, flipFromEnd(sealed, 1), aad), '④ 改密文的密文体必须报错')
    assert((body as VaultError).code === 'DECRYPT_FAILED', '密文体篡改报 DECRYPT_FAILED')

    // 认证标签（第 20 字节落在 tag 区间内）
    const tag = throws(() => openText(key, flipByte(sealed, 20), aad), '④ 改认证标签必须报错')
    assert((tag as VaultError).code === 'DECRYPT_FAILED', '标签篡改报 DECRYPT_FAILED')

    // iv（第 5 字节）
    const iv = throws(() => openText(key, flipByte(sealed, 5), aad), '④ 改 iv 必须报错')
    assert((iv as VaultError).code === 'DECRYPT_FAILED', 'iv 篡改报 DECRYPT_FAILED')

    // 截断
    const truncated = SEALED_PREFIX + Buffer.from(sealed.slice(SEALED_PREFIX.length), 'base64').subarray(0, 20).toString('base64')
    const t = throws(() => openText(key, truncated, aad), '④ 截断的密文必须报错')
    assert((t as VaultError).code === 'BAD_FORMAT', '截断属于格式问题，报 BAD_FORMAT')

    // 不是密文却当密文解
    const f = throws(() => openText(key, '这是一段明文', aad), '④ 没有前缀的值当密文解必须报错')
    assert((f as VaultError).code === 'BAD_FORMAT', '无前缀报 BAD_FORMAT')

    // 密钥长度不对是内部 bug，不能被说成密码错
    const bad = throws(() => sealText(Buffer.alloc(16), 'x', aad), '④ 密钥长度不对必须立刻报错')
    assert((bad as VaultError).code === 'INTERNAL', '密钥长度问题报 INTERNAL，不误导用户去改密码')
  }

  /* ── 6.	③ AAD 绑定位置：密文挪到别处必须解不开 ─────────
   * D31：AAD = branchId + entryId + 字段名。任意一个不同都必须失败。
   */
  {
    const key = newBranchKey()
    const raw = sealText(key, '不该外泄的正文', fieldAad(['branch-A', 'entry-1', 'body_md']))

    // 换 entryId
    const e = throws(
      () => openText(key, raw, fieldAad(['branch-A', 'entry-2', 'body_md'])),
      '③ 密文挪到别的 entryId 下必须解不开'
    )
    assert((e as VaultError).code === 'DECRYPT_FAILED', '挪位置失败时报 DECRYPT_FAILED')

    // 换分支
    throws(() => openText(key, raw, fieldAad(['branch-B', 'entry-1', 'body_md'])), '③ 换分支也必须解不开')

    // 换字段名
    throws(() => openText(key, raw, fieldAad(['branch-A', 'entry-1', 'title'])), '③ 换字段名也必须解不开')

    /* 长度前缀编码的必要性：如果 AAD 用 'a:b' 直接拼接，
     * ('a:b','c') 与 ('a','b:c') 会拼出同一个字节串，位置绑定就失效。 */
    const left = fieldAad(['a:b', 'c'])
    const right = fieldAad(['a', 'b:c'])
    assert(!left.equals(right), 'AAD 编码是单射（防拼接歧义）')
  }

  /* ── 7.	分支密钥包裹：换了分支 id 就解不开 ─────────────── */
  {
    const master = await deriveKey('主密码', newSalt())
    const branchKey = newBranchKey()
    const wrapped = wrapBranchKey(master, 'branch-A', branchKey)

    const back = unwrapBranchKey(master, 'branch-A', wrapped)
    assert(back.equals(branchKey), '同一分支能解包出原密钥')

    throws(() => unwrapBranchKey(master, 'branch-B', wrapped), '把 A 的密钥包挂到 B 分支上必须失败')

    const wrongMaster = await deriveKey('别的主密码', newSalt())
    const w = throws(() => unwrapBranchKey(wrongMaster, 'branch-A', wrapped), '换主密钥必须解不开')
    assert((w as VaultError).code === 'DECRYPT_FAILED', '密钥包解不开报 DECRYPT_FAILED')

    // 主密钥校验块：用来区分「密码错」与「数据坏」
    const check = makeCheckBlock(master)
    verifyCheckBlock(master, check) // 不抛即通过
    checks += 1
    const bp = throws(() => verifyCheckBlock(wrongMaster, check), '⑤ 错主密码必须被校验块拦住')
    assert((bp as VaultError).code === 'BAD_PASSWORD', '⑤ 校验块拦住时报 BAD_PASSWORD（不是乱码）')
  }

  /* ── 8.	⑤ 错密码必须明确报错，不能返回乱码 ──────────────
   * 走真实的 VaultStore（文件落盘 + salt + 校验块），不是只测内部函数。
   */
  {
    const store = new VaultStore(join(dir, 'vault-dir'))
    const good = await store.initialize('正确的主密码 42')

    assert(await store.exists(), '初始化后 vault.json 落盘')
    const meta = await store.read()
    assert(meta !== null, 'vault.json 能读回')
    equal(meta!.kdf, 'scrypt', '记录 KDF 名称')
    assert(!JSON.stringify(meta).includes('正确的主密码'), 'vault.json 里不得出现主密码原文')

    const unlocked = await store.unlock('正确的主密码 42')
    assert(unlocked.equals(good.masterKey), '同密码解锁得到同一主密钥')

    const e = await rejects(() => store.unlock('错的主密码'), '⑤ 错密码必须抛错')
    assert((e as VaultError).code === 'BAD_PASSWORD', '⑤ 错密码报 BAD_PASSWORD')
    const described = describeVaultError(e)
    assert(/主密码|密码/.test(described.message), `⑤ 错密码的说明里应提到密码：${described.message}`)
    assert(!/unable to authenticate|Unsupported state|digital envelope/i.test(described.message),
      '⑤ 报错不得漏出 OpenSSL 原文')
    assert(described.hint.length > 0, '⑤ 错密码要给出下一步怎么做')

    // 重复初始化必须拒绝——覆盖 salt 会让已加密数据永久解不开
    const again = await rejects(() => store.initialize('新密码'), '已初始化时不许再设置一次主密码')
    assert((again as VaultError).code === 'INTERNAL', '重复初始化被拒绝')

    // vault.json 损坏不能被当成「还没初始化」（否则会覆盖用户的 salt → 全库报废）
    const brokenDir = join(dir, 'vault-broken')
    const brokenStore = new VaultStore(brokenDir)
    await brokenStore.initialize('密码')
    const file = brokenStore.path
    const fs = await import('node:fs/promises')
    await fs.writeFile(file, '{ not json at all', 'utf8')
    const broken = await rejects(() => brokenStore.read(), '损坏的 vault.json 必须报错而不是返回 null')
    assert((broken as VaultError).code === 'BAD_FORMAT', '损坏的 vault.json 报 BAD_FORMAT')
    assert(
      /备份|不要删除/.test(describeVaultError(broken).hint),
      '损坏时提示先备份，别删文件'
    )
  }

  /* ── 9.	Vault 端到端：密钥链 + ⑥ 库内直查不到原文 ────── */
  vault = new Vault(new VaultStore(join(dir, 'vault-main')), app.db)
  await vault.initialize('主密码 2026')

  {
    assert(vault.unlocked, '设置完主密码即处于解锁状态')
    equal(vault.listEncryptedBranchIds(), [], '还没有分支持有密钥')

    const keyA = vault.ensureBranchKey(secretBranch.id)
    equal(keyA.length, 32, '首次取密钥时自动生成 32 字节分支密钥')

    // 落盘了
    const ref = app.db
      .prepare('SELECT crypto_ref AS ref FROM branch WHERE id = :id')
      .get<{ ref: string | null }>({ id: secretBranch.id })!.ref
    assert(typeof ref === 'string' && ref.length > 0, 'crypto_ref 写回了 branch 表（S1 预留的列终于用上）')
    assert(!ref!.includes(Buffer.from(keyA).toString('base64')), 'crypto_ref 里不是明文密钥')

    // 再取一次，走的是解包路径而不是新建
    const keyA2 = vault.ensureBranchKey(secretBranch.id)
    assert(keyA2.equals(keyA), '同一分支重复取密钥得到同一把（不会每次新建）')

    // 不同分支之间密钥不同（D9 分支级）
    const keyB = vault.ensureBranchKey(plainBranch.id)
    assert(!keyB.equals(keyA), '不同分支的密钥互不相同（分支级加密）')

    equal(vault.listEncryptedBranchIds().sort(), [secretBranch.id, plainBranch.id].sort(), '两个分支都持有密钥')
  }

  /* ── 10.	⑥ 真正写进库：直查数据库看不到原文 ──────────
   * 这条抓的是「加密只在界面层做、库里还是明文」——
   * 那种实现界面上看起来完全正常，但只要有人拿到 .db 文件就全漏了。
   */
  {
    const entry = app.repos.entries.create({
      primaryBranchId: secretBranch.id,
      title: '体检报告 2026-11',
      bodyMd: '血压 118/76，血脂偏高',
      roleIds: [role.id],
      fields: { ldl: 3.8, note: '医生说三个月后复查' }
    })

    const sealedTitle = vault.sealField(secretBranch.id, entry.id, 'title', entry.title)
    const sealedBody = vault.sealField(secretBranch.id, entry.id, 'body_md', entry.bodyMd)
    app.db
      .prepare('UPDATE entry SET title = :title, body_md = :body WHERE id = :id')
      .run({ title: sealedTitle, body: sealedBody, id: entry.id })

    // ⑥ 头号断言：绕过仓储、直接翻库文件
    const rawTitle = app.db.prepare('SELECT title FROM entry WHERE id = :id').get<{ title: string }>({ id: entry.id })!
    const rawBody = app.db.prepare('SELECT body_md AS body FROM entry WHERE id = :id').get<{ body: string }>({ id: entry.id })!
    assert(!rawBody.body.includes('血压'), '⑥ 库里直查不得出现正文原文')
    assert(!rawTitle.title.includes('体检'), '⑥ 库里直查不得出现标题原文（D31 标题也加密）')
    assert(isSealed(rawTitle.title) && isSealed(rawBody.body), '⑥ 两个字段都已变成密文')

    // 整个 .db 文件里也搜不到（防止「密文写库、明文写日志/影子表」）
    app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    const fileBytes = readFileSync(dbPath)
    assert(!fileBytes.includes(Buffer.from('血压 118/76', 'utf8')), '⑥ 库文件字节里搜不到正文原文')
    assert(!fileBytes.includes(Buffer.from('体检报告 2026-11', 'utf8')), '⑥ 库文件字节里搜不到标题原文')

    // 解密回去
    equal(vault.openField(secretBranch.id, entry.id, 'title', rawTitle.title), '体检报告 2026-11', '标题能解回原文')
    equal(vault.openField(secretBranch.id, entry.id, 'body_md', rawBody.body), '血压 118/76，血脂偏高', '正文能解回原文')

    // 明文分支的字段不受影响（共存）
    equal(vault.openField(plainBranch.id, entry.id, 'body_md', '没加密的正文'), '没加密的正文', '非密文值原样返回（明文/密文共存）')

    // 挪位置：把正文密文塞到 title 位置
    throws(
      () => vault.openField(secretBranch.id, entry.id, 'title', sealedBody),
      '③ 正文密文当标题解必须失败（AAD 含字段名）'
    )
    // 挪条目
    throws(
      () => vault.openField(secretBranch.id, 'another-entry', 'title', sealedTitle),
      '③ 换个 entryId 解同一条密文必须失败（AAD 含 entryId）'
    )
    // 挪分支
    throws(
      () => vault.openField(plainBranch.id, entry.id, 'title', sealedTitle),
      '③ 换个分支解同一密文必须失败（AAD 含 branchId）'
    )
  }

  /* ── 11.	锁上之后不能再解密 ────────────────────────── */
  {
    const sealed = vault.sealField(secretBranch.id, 'e-x', 'title', '锁前加密')
    vault.lock()
    assert(!vault.unlocked, 'lock() 之后是锁定状态')
    const e = throws(() => vault.openField(secretBranch.id, 'e-x', 'title', sealed), '锁定后解密必须失败')
    assert((e as VaultError).code === 'NO_KEY', '锁定后报 NO_KEY，提示先解锁')
    assert(/解锁|主密码/.test(describeVaultError(e).message), `锁定提示应说明怎么解锁：${describeVaultError(e).message}`)
  }

  /* ── 12.	重新解锁后同一份数据仍能解开 ──────────────────
   * 这条测的是「密钥链落盘后可复原」：分支密钥不是只活在内存里。
   */
  {
    const sealedRow = app.db
      .prepare('SELECT id, title FROM entry WHERE title LIKE :p LIMIT 1')
      .get<{ id: string; title: string }>({ p: `${SEALED_PREFIX}%` })!
    assert(sealedRow !== undefined, '库里能找回到那条已加密的条目')
    const sealedTitle = sealedRow.title
    const entryId = sealedRow.id

    await vault.unlock('主密码 2026')
    equal(vault.openField(secretBranch.id, entryId, 'title', sealedTitle), '体检报告 2026-11', '锁上再解锁后能从库里解开原文（密钥链可复原）')

    // 换一个全新的 Vault 实例（模拟重启），同样能解开
    const fresh = new Vault(new VaultStore(join(dir, 'vault-main')), app.db)
    assert(!fresh.unlocked, '新实例初始是锁定的')
    const bad = await rejects(() => fresh.unlock('错误密码'), '新实例用错密码解锁失败')
    assert((bad as VaultError).code === 'BAD_PASSWORD', '新实例错密码报 BAD_PASSWORD')
    await fresh.unlock('主密码 2026')
    equal(fresh.openField(secretBranch.id, entryId, 'title', sealedTitle), '体检报告 2026-11', '重启后仍能解开（salt + 密钥包都在盘上）')
  }

  /* ── 13.	二进制密封（分支密钥包裹用，也为附件预留）──── */
  {
    const key = newBranchKey()
    const aad = Buffer.from('bin', 'utf8')
    const payload = Buffer.from([0, 1, 2, 253, 254, 255])
    const sealed = sealBytes(key, payload, aad)
    assert(sealBytes(key, payload, aad).equals(sealed) === false, '二进制密封同样每次不同（iv 随机）')
    assert(openBytes(key, sealed, aad).equals(payload), '二进制密封能还原（含非 UTF-8 字节）')
    const flipped = Buffer.from(sealed)
    flipped[flipped.length - 1] ^= 0xff
    throws(() => openBytes(key, flipped, aad), '二进制密文被改必须报错')
  }

  /* ── 14.	报错文案体检：不许漏密码学原文 ─────────────
   * D31「报错必须说人话」。这里把各种错误来源都过一遍 describeVaultError。
   */
  {
    const forbidden = /unable to authenticate|Unsupported state|digital envelope|ERR_CRYPTO|OpenSSL|padding/i
    const key = newBranchKey()
    const aad = fieldAad(['b', 'e', 'f'])
    const sealed = sealText(key, 'abc', aad)

    const samples: unknown[] = [
      throws(() => openText(key, flipByte(sealed, 1), aad), '篡改'),
      throws(() => openText(key, 'no-prefix', aad), '无前缀'),
      throws(() => sealText(Buffer.alloc(8), 'x', aad), '密钥长度'),
      new Error('unable to authenticate data'),
      'not an error at all'
    ]
    for (const sample of samples) {
      const d = describeVaultError(sample)
      assert(!forbidden.test(d.message), `报错文案不得漏出密码学原文：${d.message}`)
      assert(!forbidden.test(d.hint), `提示文案不得漏出密码学原文：${d.hint}`)
      assert(d.message.length > 0 && d.hint.length > 0, '每条错误都有说明与下一步')
    }
  }

  /* ── 15.	标题加密后按标题搜索失效，且不许用「明文影子列」绕过 ──
   * 背景（D31 已记录）：标题一起加密后，`WHERE title LIKE '%体检%'` 命中 0 条，
   * `ix_entry_title` 失去意义，计划退化成 `SCAN entry`。S11 检索如果直接照抄
   * S3 的 LIKE 扫 title，加密分支永远搜不到东西——**不报错，是静默的功能缺失**。
   *
   * 这条断言守的不是"搜索坏了"（那本来就是加密的代价），而是**修法**：
   * 有人为了让搜索能用，会在 entry 表上加一个明文列（`title_search` / `search_text`）
   * 存一份原文——数据库里就又有明文了，D31 的整个加密前提被悄悄废掉，
   * 而界面上完全看不出异常。所以要扫 entry 表的**每一个文本列**，
   * 任何一列出现原文都算违规。
   *
   * 这条能独立失败：即使 `title` 正确地存着密文，只要多出一个明文列它就会红。
   * 上一条 ⑥ 抓的是"该加密的没加密"，这条抓的是"加密了但旁边留了后门"。
   */
  {
    const probeRole = app.repos.roles.create({ name: 'search-probe' })
    const probeBranch = app.repos.branches.create({
      roleId: probeRole.id,
      name: '搜索探针',
      securityOverride: 'encrypted'
    })
    const plainTitle = '体检报告 2026-11'
    const plainBody = '血压 118/76，血脂偏高'
    const probeEntry = app.repos.entries.create({
      primaryBranchId: probeBranch.id,
      title: plainTitle,
      bodyMd: plainBody,
      roleIds: [probeRole.id]
    })
    const sealedTitle = vault.sealField(probeBranch.id, probeEntry.id, 'title', plainTitle)
    const sealedBody = vault.sealField(probeBranch.id, probeEntry.id, 'body_md', plainBody)
    app.db
      .prepare('UPDATE entry SET title = :t, body_md = :b WHERE id = :id')
      .run({ t: sealedTitle, b: sealedBody, id: probeEntry.id })

    const byPlain = app.db
      .prepare('SELECT id FROM entry WHERE title LIKE :q')
      .all<{ id: string }>({ q: '%体检%' })
      .filter((row) => row.id === probeEntry.id)
    equal(byPlain.length, 0, '加密后按标题原文搜索命中 0 条（D31 已知后果，S11 不能靠 LIKE 扫 title）')

    const plan = app.db
      .prepare('EXPLAIN QUERY PLAN SELECT id FROM entry WHERE title LIKE :q')
      .all<{ detail: string }>({ q: '%体检%' })
    const detail = plan.map((row) => row.detail).join(' ')
    assert(/SCAN entry/.test(detail), `前缀通配的 LIKE 走全表扫描（实际计划：${detail}）`)

    /* 核心：扫 entry 表的全部列，任何一列不得出现正文/标题原文。
     * 用 SELECT * 而不是列举列名——将来加列时这条断言自动覆盖，不用改。 */
    const row = app.db.prepare('SELECT * FROM entry WHERE id = :id').get<Record<string, unknown>>({
      id: probeEntry.id
    })!
    const offenders: string[] = []
    for (const [column, value] of Object.entries(row)) {
      if (typeof value !== 'string') continue
      if (value.includes('血压') || value.includes('体检报告')) offenders.push(column)
    }
    equal(offenders, [], 'entry 表的任何一列都不得含原文（防止加明文影子列来"修好"搜索）')
  }

  /* ── 16.	fields 按 key 密封：类型必须原样往返 ────────────
   * 这是「按 key 密封」（S8.1 决定）最容易写错的地方：
   * `FieldValue = string | number | boolean | null`，如果密封时用 `String(3.8)`，
   * 解出来变成字符串 `"3.8"`，字段表里 type=number 的格子会变成文本框，
   * 按数值排序也跟着坏——而且**不报任何错**，只是类型悄悄退化。
   * 所以密封的是 JSON 文本，解回来 JSON.parse 拿原类型。
   */
  {
    const fRole = app.repos.roles.create({ name: 'fields-probe' })
    const fBranch = app.repos.branches.create({
      roleId: fRole.id,
      name: '字段探针',
      securityOverride: 'encrypted'
    })
    const fEntry = app.repos.entries.create({
      primaryBranchId: fBranch.id,
      title: '字段类型',
      roleIds: [fRole.id]
    })

    const original: Record<string, FieldValue> = {
      ldl: 3.8,
      systolic: 118,
      flagged: true,
      notFlagged: false,
      note: '医生说三个月后复查',
      empty: null,
      numericString: '42',
      tricky: '含 "引号" 和 \\反斜杠 和 换行\n第二行'
    }

    const sealed = sealFields(vault, fBranch.id, fEntry.id, original)

    // ① 每个值都变成密文
    equal(
      Object.keys(sealed).sort(),
      Object.keys(original).sort(),
      '密封后 key 一个不少'
    )
    for (const [key, value] of Object.entries(sealed)) {
      assert(isSealed(value), `字段「${key}」已变成密文`)
    }

    // ② 类型原样往返——数字还是数字，布尔还是布尔，null 还是 null
    const opened = openFields(vault, fBranch.id, fEntry.id, sealed)
    equal(opened, original, '解回来与原始对象完全一致（含类型）')
    assert(typeof opened.ldl === 'number', '数字字段解出来仍是 number，不是字符串')
    equal(opened.ldl, 3.8, '浮点值无损')
    assert(typeof opened.flagged === 'boolean', '布尔字段解出来仍是 boolean')
    assert(opened.empty === null, 'null 字段解出来仍是 null')
    assert(typeof opened.numericString === 'string', '字符串 "42" 仍是字符串，没被当成数字')
    equal(opened.tricky, original.tricky, '含引号/反斜杠/换行的字符串无损')

    // ③ 写进库后，库里每一格都是密文
    const storedJson = JSON.stringify(sealed)
    app.db
      .prepare('UPDATE entry SET fields = :f WHERE id = :id')
      .run({ f: storedJson, id: fEntry.id })
    const row = app.db
      .prepare('SELECT fields FROM entry WHERE id = :id')
      .get<{ fields: string }>({ id: fEntry.id })!
    assert(!row.fields.includes('三个月后复查'), '库里搜不到字段')
    assert(!row.fields.includes('"systolic":118'), '库里搜不到数字')
    const reread = JSON.parse(row.fields) as Record<string, unknown>
    equal(countSealed(reread), Object.keys(original).length, '库里每一格都是密文')

    // ④ 解开真实存的那份
    equal(
      openFields(vault, fBranch.id, fEntry.id, reread),
      original,
      '从库里读出来解开，与原始对象一致'
    )

    /* ⑤ 每个 key 的 AAD 都不同：把 ldl 的密文挪到 systolic 上必须解不开 */
    throws(
      () => openFieldValue(vault, fBranch.id, fEntry.id, 'systolic', sealed.ldl),
      '③ 把 ldl 的密文当 systolic 解必须失败（AAD 含字段名）'
    )
    // 换条目也必须解不开
    throws(
      () => openFieldValue(vault, fBranch.id, 'other-entry', 'ldl', sealed.ldl),
      '③ 换个 entryId 解同一个字段密文必须失败'
    )

    /* ⑥ 幂等：已是密文的值不再二次密封。
     * 这条防的是 S8.4 迁移脚本跑两遍——套两层后解密只解一层，
     * 表现为「字段显示成一段密文」，很难查。 */
    equal(
      sealFieldValue(vault, fBranch.id, fEntry.id, 'ldl', sealed.ldl),
      sealed.ldl,
      '⑥ 已经是密文的值再密封一次，结果不变（迁移可重复执行）'
    )
    equal(
      openFieldValue(vault, fBranch.id, fEntry.id, 'ldl', sealed.ldl),
      3.8,
      '二次密封后仍能解回原值'
    )

    // ⑦ 明文共存：迁移没覆盖到的旧数据原样可读
    equal(
      openFieldValue(vault, fBranch.id, fEntry.id, 'legacy', '还没迁移的明文'),
      '还没迁移的明文',
      '明文值原样返回（迁移可逐条进行、随时中断）'
    )
    equal(
      openFieldValue(vault, fBranch.id, fEntry.id, 'legacyNum', 42),
      42,
      '明文数字原样返回'
    )

    // ⑧ 解密后不是合法 JSON → 必须报错，不能静默返回 null
    // （静默 null 会让字段表显示空格子，用户以为数据丢了）
    const garbage = vault.sealField(fBranch.id, fEntry.id, 'fields.broken', 'not-json-at-all')
    const bad = throws(
      () => openFieldValue(vault, fBranch.id, fEntry.id, 'broken', garbage),
      '⑧ 解密后不是合法数据必须报错，不能静默返回 null'
    )
    assert((bad as VaultError).code === 'BAD_FORMAT', '⑧ 内容损坏报 BAD_FORMAT')
  }

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S8.1 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S8.1 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
