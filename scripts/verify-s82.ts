/**
 * S8.2 验收：恢复码（D31 偏好 3：12 个词，256 词表）。
 *
 * 这个切片最危险的失败方式不是「生成不出恢复码」，而是
 * **恢复码生成得漂漂亮亮，真出事时却救不回数据**。
 * 所以主角断言是「忘记密码 → 只有恢复码 → 数据真的解开了」这条完整链路，
 * 不是「12 个词长得对」。
 *
 * 判据（对应 D31「安全但错」的口径）：
 *   ① 抄错一个词必须被校验位拦住，且指出是第几个词
 *   ② 词表外的词必须报「第几个词不认识」，不能静默当成错的
 *   ③ 恢复码必须能解开**真实加密的数据**（不是只解开 masterKey）
 *   ④ 改密码后，旧密码失效、恢复码照旧可用
 *   ⑤ 用恢复码重设密码后，恢复码本身不变（用户手上那张纸不作废）
 *   ⑥ vault.json 里不得出现 masterKey 明文、不得出现恢复码原文
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { Vault, VaultError, describeVaultError } from '../main/crypto/vault'
import { VaultStore, META_VERSION } from '../main/crypto/store'
import {
  checksumByte,
  formatRecoveryCode,
  generateRecoveryCode,
  normalizeRecoveryInput,
  parseRecoveryCode,
  recoveryKeyFromEntropy,
  unknownWords
} from '../main/crypto/recovery'
import { RECOVERY_WORDS, WORD_COUNT, WORDS, WORD_INDEX } from '../main/crypto/wordlist'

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

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s82-'))

  /* ── 1.	词表本身的硬约束（用错就永久失效，必须钉死）──── */
  {
    equal(WORDS.length, WORD_COUNT, `词表必须是 ${WORD_COUNT} 个（256 = 2^8，一个词编码一字节）`)
    equal(WORD_INDEX.size, WORD_COUNT, '词表内无重复（重复词会让两个不同字节撞成同一个词）')
    equal(RECOVERY_WORDS, 12, '恢复码 12 个词（D31 偏好 3）')

    const badAlphabet = WORDS.filter((w) => !/^[a-z]{3,8}$/.test(w))
    equal(badAlphabet, [], '每个词都是 3–8 个小写字母（长了难抄，短了容易撞）')

    const initials = new Set(WORDS.map((w) => w[0]))
    equal(initials.size, 26, '26 个字母都有词（抄错时能按首字母快速定位）')

    // 形近/同音对不能同时出现——这是「抄错」的主要来源
    const confusable: [string, string][] = [
      ['to', 'too'],
      ['cat', 'cats'],
      ['there', 'their']
    ]
    for (const [a, b] of confusable) {
      assert(!(WORD_INDEX.has(a) && WORD_INDEX.has(b)), `形近词不得同时出现在词表：${a} / ${b}`)
    }
  }

  /* ── 2.	编解码：生成 → 解析 → 还原同一份熵 ───────────────
   * 这条守的是**编解码对称性**：自己生成的恢复码必须能被自己解析回来。
   * 两侧一旦不对称（比如解码多吃一个字节、编码少写一个），
   * 用户抄下来的纸就是废纸——而生成时的输出看起来完全正常。
   */
  {
    for (let round = 0; round < 20; round += 1) {
      const { words, text } = generateRecoveryCode()
      equal(words.length, RECOVERY_WORDS, `第 ${round + 1} 次生成：12 个词`)
      const unknown = unknownWords(words)
      equal(unknown, [], '生成的词全部在词表内')

      /* 把解析包成断言而不是让它直接抛：崩溃时报告「哪条性质被破坏」
       * （编解码不对称），而不是甩一段栈给用户。 */
      let parsed: ReturnType<typeof parseRecoveryCode> | null = null
      try {
        parsed = parseRecoveryCode(text)
      } catch (err) {
        assert(
          false,
          `自己生成的恢复码必须能解析回来（编解码对称）——实际失败：${describeVaultError(err).message}`
        )
      }
      equal(parsed!.words, words, '解析回来是同一组词')
      equal(parsed!.entropy.length, RECOVERY_WORDS - 1, '熵 = 11 字节（88 bit）')

      // 校验字节确实是 sha256(熵)[0]
      equal(checksumByte(parsed!.entropy), WORD_INDEX.get(words[RECOVERY_WORDS - 1]),
        '最后一个词 = 前 11 个字节的校验字节')
    }

    // 随机性：两次生成不应相同（撞上说明随机源坏了）
    const a = generateRecoveryCode().text
    const b = generateRecoveryCode().text
    assert(a !== b, '两次生成的恢复码不同（随机源工作）')
  }

  /* ── 3.	输入容错：用户抄的是带序号的纸，粘贴方式千奇百怪 ── */
  {
    const { words, text } = generateRecoveryCode()
    const joined = words.join(' ')

    // 正常空格
    equal(parseRecoveryCode(joined).words, words, '空格分隔能解析')
    // 多个空格 / 换行 / 制表符
    equal(parseRecoveryCode(words.join('   \n\t ')).words, words, '多余空白能解析')
    // 大写
    equal(parseRecoveryCode(joined.toUpperCase()).words, words, '大写能解析（用户可能抄成全大写）')
    // 带行号（formatRecoveryCode 的产物）
    equal(parseRecoveryCode(text).words, words, '带编号格式能解析')
    // 带逗号 / 中文顿号
    equal(parseRecoveryCode(words.join('，')).words, words, '中文逗号分隔能解析')
    equal(parseRecoveryCode(words.join('、')).words, words, '顿号分隔能解析')

    /* 但**不做模糊匹配**：拼错的词必须报错，绝不猜。
     * 猜错等于用错的密钥去解，比直接报错更糟。 */
    const typo = words.slice()
    typo[3] = `${typo[3]}x`
    const e = throws(() => parseRecoveryCode(typo.join(' ')), '拼错的词必须报错，不能猜')
    const msg = (e as VaultError).message
    assert(msg.includes('第 4 个'), `错误信息应指出第 4 个词，实际：${msg}`)
  }

  /* ── 4.	① 抄错一个词：校验位必须拦住，并指出问题 ────────── */
  {
    const { words } = generateRecoveryCode()
    // 把一个中间词换成另一个合法词（不是拼错，是抄错了）
    const swapped = words.slice()
    const original = swapped[5]
    const replacement = WORDS[(WORD_INDEX.get(original) as number) ^ 0xff]
    swapped[5] = replacement

    const e = throws(() => parseRecoveryCode(swapped.join(' ')), '① 抄错一个词必须被校验位拦住')
    const err = e as VaultError
    equal(err.code, 'BAD_FORMAT', '① 校验失败报 BAD_FORMAT')

    /* 这条是关键：用户看不出「哪里错了」，所以信息里必须给出
     * 「应该是什么 / 你写的是什么」，让他能定位到那一行。 */
    assert(/校验位对不上/.test(err.message), `① 报错要说明是校验位问题：${err.message}`)
    assert(err.message.includes(WORDS[checksumByte(Buffer.from(swapped.slice(0, 11).map((w) => WORD_INDEX.get(w) as number)))]),
      `① 报错应给出正确的最后一个词：${err.message}`)

    const d = describeVaultError(err)
    assert(/核对|检查|原稿/.test(d.hint), `① 提示要告诉用户下一步怎么做：${d.hint}`)
  }

  /* ── 5.	② 词数不对 / 有不认识的词 → 分开报 ──────────────── */
  {
    const { words } = generateRecoveryCode()

    const short = throws(() => parseRecoveryCode(words.slice(0, 11).join(' ')), '② 词数不足要报错')
    assert(/12 个词/.test((short as VaultError).message), '② 说清应该是 12 个词')
    assert(/输入了 11/.test((short as VaultError).message), '② 说清实际输入了几个')

    const withGarbage = words.slice()
    withGarbage[2] = 'qwertyuiop'
    const bad = throws(() => parseRecoveryCode(withGarbage.join(' ')), '② 词表外的词要报错')
    assert(/第 3 个/.test((bad as VaultError).message), '② 指出是第 3 个词不认识')
    assert(/qwertyuiop/.test((bad as VaultError).message), '② 把那个词原样显示出来')

    // 顺序颠倒也是抄错的一种，校验位会拦住
    const reversed = words.slice().reverse()
    throws(() => parseRecoveryCode(reversed.join(' ')), '② 顺序颠倒必须被拦住')
  }

  /* ── 6.	③ 端到端：忘记密码，只有恢复码，数据真的解开 ──────
   * 这是本切片的主角断言。前面所有格式检查加起来，都抵不上这一条。
   */
  const dbPath = join(dir, 'second-brain.db')
  const vaultDir = join(dir, 'vault')
  const app = openAppDatabase(dbPath)
  const role = app.repos.roles.create({ name: 'gamer' })
  /* 故意用**普通**分支：S8.2 测的是保险库与恢复码本身，
   * 条目内容由本文件手工 vault.sealField 密封。
   * 若放在加密分支里，仓储会用它自己的密钥再封一层，
   * 就变成两套密钥混用——解不开时很难判断是恢复码的问题还是接线的问题。 */
  const secretBranch = app.repos.branches.create({
    roleId: role.id,
    name: '体检'
  })

  let recoveryText = ''

  {
    const vault = new Vault(new VaultStore(vaultDir), app.db)
    const result = await vault.initialize('我的主密码 2026')
    recoveryText = result.recovery.text

    equal(result.recovery.words.length, RECOVERY_WORDS, '初始化返回 12 个词的恢复码')

    // 写一条真实加密的数据
    const entry = app.repos.entries.create({
      primaryBranchId: secretBranch.id,
      title: '体检报告 2026-11',
      bodyMd: '血压 118/76',
      roleIds: [role.id],
      fields: { ldl: 3.8, flagged: true }
    })
    const sealedTitle = vault.sealField(secretBranch.id, entry.id, 'title', entry.title)
    const sealedBody = vault.sealField(secretBranch.id, entry.id, 'body_md', entry.bodyMd)
    app.db
      .prepare('UPDATE entry SET title = :t, body_md = :b WHERE id = :id')
      .run({ t: sealedTitle, b: sealedBody, id: entry.id })

    // ⑥ vault.json 里不得有明文 masterKey 或恢复码原文
    const metaRaw = readFileSync(join(vaultDir, 'vault.json'), 'utf8')
    const meta = JSON.parse(metaRaw)
    equal(meta.version, META_VERSION, 'vault.json 是 v2 结构（两层密钥链）')
    assert(typeof meta.wrappedByPassword === 'string', 'masterKey 被密码 KEK 包裹后落盘')
    assert(typeof meta.wrappedByRecovery === 'string', 'masterKey 被恢复码 KEK 包裹后落盘')
    assert(meta.wrappedByPassword !== meta.wrappedByRecovery,
      '两个包裹块不同（各自的 AAD 与 KEK 都不同）')
    assert(!metaRaw.includes('我的主密码'), '⑥ vault.json 不得出现主密码原文')
    assert(!metaRaw.includes(result.recovery.words[0] + ' ' + result.recovery.words[1]),
      '⑥ vault.json 不得出现恢复码原文')
    /* masterKey 不得裸存：vault.json 里只有 salt / 两个包裹块 / 校验块。
     * 用「允许出现的键」白名单判断，比黑名单更严格——将来加字段必须复审。 */
    const allowedKeys = [
      'version', 'kdf', 'kdfParams', 'salt', 'wrappedByPassword',
      'wrappedByRecovery', 'checkBlock', 'createdAt', 'updatedAt'
    ]
    equal(Object.keys(meta).sort(), allowedKeys.sort(), '⑥ vault.json 只有预期的这些键（没有裸存密钥）')

    vault.lock()
  }

  /* 现在模拟「用户忘了密码」：新进程、只剩恢复码 */
  {
    const vault = new Vault(new VaultStore(vaultDir), app.db)
    assert(!vault.unlocked, '新实例是锁定的')

    // 错误密码确认真的解不开
    const bad = await rejects(() => vault.unlock('我记错了'), '错误密码解不开')
    equal((bad as VaultError).code, 'BAD_PASSWORD', '错误密码报 BAD_PASSWORD')

    /* 恢复码解锁。
     * 包成断言而不是直接 await：解不开时报告的应该是
     * 「恢复码必须能解锁」这条性质，而不是一段 RecoveryError 栈。 */
    try {
      await vault.unlockWithRecoveryCode(recoveryText)
    } catch (err) {
      assert(false, `③ 用恢复码能解锁（实际失败：${describeVaultError(err).message}）`)
    }
    assert(vault.unlocked, '③ 用恢复码能解锁')

    /* ③ 头号断言：解开的是**真实加密的数据**，不是只解开了 masterKey */
    const row = app.db
      .prepare('SELECT id, title, body_md AS body FROM entry WHERE primary_branch_id = :b LIMIT 1')
      .get<{ id: string; title: string; body: string }>({ b: secretBranch.id })!
    equal(
      vault.openField(secretBranch.id, row.id, 'title', row.title),
      '体检报告 2026-11',
      '③ 恢复码解出了真实加密的标题'
    )
    equal(
      vault.openField(secretBranch.id, row.id, 'body_md', row.body),
      '血压 118/76',
      '③ 恢复码解出了真实加密的正文'
    )

    // 分支密钥是在 masterKey 基础上包裹的，所以恢复码也能拿到它
    const key = vault.ensureBranchKey(secretBranch.id)
    equal(key.length, 32, '③ 恢复码解锁后能取到分支密钥')

    // 错恢复码必须报错
    const wrongCode = generateRecoveryCode().text
    const wrong = await rejects(() => vault.unlockWithRecoveryCode(wrongCode), '别人生成的恢复码解不开')
    assert((wrong as VaultError).code === 'BAD_PASSWORD' || (wrong as VaultError).code === 'BAD_FORMAT',
      '错误恢复码报 BAD_PASSWORD 或 BAD_FORMAT')
  }

  /* ── 7.	④ 改密码：旧密码失效，恢复码照旧可用 ───────────── */
  {
    const vault = new Vault(new VaultStore(vaultDir), app.db)
    await vault.changePassword('我的主密码 2026', '新主密码 2027')

    // 旧密码失效
    const fresh = new Vault(new VaultStore(vaultDir), app.db)
    const old = await rejects(() => fresh.unlock('我的主密码 2026'), '④ 改密码后旧密码必须失效')
    equal((old as VaultError).code, 'BAD_PASSWORD', '④ 旧密码报 BAD_PASSWORD')

    // 新密码可用
    try {
      await fresh.unlock('新主密码 2027')
    } catch (err) {
      assert(false, `④ 新密码能解锁（实际失败：${describeVaultError(err).message}）`)
    }
    assert(fresh.unlocked, '④ 新密码能解锁')

    // 数据没被重新加密，但依然能解开
    const row = app.db
      .prepare('SELECT id, body_md AS body FROM entry WHERE primary_branch_id = :b LIMIT 1')
      .get<{ id: string; body: string }>({ b: secretBranch.id })!
    equal(fresh.openField(secretBranch.id, row.id, 'body_md', row.body), '血压 118/76',
      '④ 改密码没有破坏已加密数据（只重新包裹 masterKey）')

    // 恢复码仍然可用——这是「改密码不用重新抄恢复码」的意思
    const viaRecovery = new Vault(new VaultStore(vaultDir), app.db)
    await viaRecovery.unlockWithRecoveryCode(recoveryText)
    equal(viaRecovery.openField(secretBranch.id, row.id, 'body_md', row.body), '血压 118/76',
      '④ 改密码后恢复码照旧可用')
  }

  /* ── 8.	⑤ 用恢复码重设密码：恢复码本身不变 ─────────────── */
  {
    const vault = new Vault(new VaultStore(vaultDir), app.db)
    await vault.resetPasswordWithRecoveryCode(recoveryText, '又一个新密码 2028')

    const fresh = new Vault(new VaultStore(vaultDir), app.db)
    await fresh.unlock('又一个新密码 2028')
    assert(fresh.unlocked, '⑤ 重设后的新密码能解锁')

    const row = app.db
      .prepare('SELECT id, title FROM entry WHERE primary_branch_id = :b LIMIT 1')
      .get<{ id: string; title: string }>({ b: secretBranch.id })!
    equal(fresh.openField(secretBranch.id, row.id, 'title', row.title), '体检报告 2026-11',
      '⑤ 重设密码后数据完好')

    /* ⑤ 恢复码没变：用户手上那张纸继续有效。
     * 换恢复码会让用户手上唯一的那份纸质备份作废，是更糟的设计。 */
    const again = new Vault(new VaultStore(vaultDir), app.db)
    try {
      await again.unlockWithRecoveryCode(recoveryText)
    } catch (err) {
      assert(false, `⑤ 重设密码后，原来那张恢复码仍然有效（实际失败：${describeVaultError(err).message}）`)
    }
    assert(again.unlocked, '⑤ 重设密码后，原来那张恢复码仍然有效')
  }

  /* ── 9.	v1 旧保险库：不能假装有恢复码 ───────────────────
   * v1 结构下 masterKey = scrypt(密码, salt)，恢复码结构上不存在。
   * 必须明确说「没有恢复码」，而不是让用户以为抄对了却解不开。
   */
  {
    const v1Dir = join(dir, 'vault-v1')
    const store = new VaultStore(v1Dir)
    // 手写一份 v1 meta（模拟 S8.1 早期版本留下的保险库）
    const { deriveKey, newSalt } = await import('../main/crypto/kdf')
    const { makeCheckBlock } = await import('../main/crypto/keys')
    const salt = newSalt()
    const kek = await deriveKey('旧密码', salt)
    await store.write({
      version: 1,
      kdf: 'scrypt',
      kdfParams: { N: 1 << 15, r: 8, p: 3, keyLen: 32 },
      salt: salt.toString('base64'),
      checkBlock: makeCheckBlock(kek),
      createdAt: Date.now(),
      updatedAt: Date.now()
    })

    // v1 用密码能解开
    const unlocked = await store.unlock('旧密码')
    assert(unlocked.length === 32, 'v1 保险库用密码仍能解锁（向后兼容）')

    // 用恢复码必须明确拒绝
    const e = await rejects(() => store.unlockWithRecoveryCode(recoveryText), 'v1 保险库没有恢复码，必须明确拒绝')
    assert((e as VaultError).code === 'NO_KEY', 'v1 拒绝恢复码时报 NO_KEY')
    assert(/旧版本/.test((e as VaultError).message), 'v1 报错要说清是版本问题')
  }

  /* ── 10.	恢复码 KEK 的域分离 ────────────────────────── */
  {
    const { entropy } = parseRecoveryCode(recoveryText)
    const kek = recoveryKeyFromEntropy(entropy)
    equal(kek.length, 32, '恢复码 KEK 是 32 字节')
    assert(!kek.equals(entropy), 'KEK 不等于原始熵（HKDF 做了域分离）')

    // 同样熵必须得到同样 KEK（否则换个进程就解不开了）
    const again = recoveryKeyFromEntropy(entropy)
    assert(kek.equals(again), '同熵得到同 KEK（确定性）')

    // 差一个字节完全不同
    const tweaked = Buffer.from(entropy)
    tweaked[0] ^= 0x01
    assert(!kek.equals(recoveryKeyFromEntropy(tweaked)), '熵改一字节，KEK 完全不同')
  }

  /* ── 11.	格式化输出可读性（用户要照着抄）────────────── */
  {
    const { words } = generateRecoveryCode()
    const text = formatRecoveryCode(words)
    const lines = text.split('\n')
    equal(lines.length, 6, '12 个词排成 6 行（每行 2 个，280px 侧栏放得下）')
    for (const line of lines) {
      /* 序号用**空格**补齐（「 1.」而不是「01.」）：
       * 用户是照着抄到纸上，空格比前导零更接近手写习惯，
       * 也不会让人误以为要抄 "01"。所以这里匹配 \d{1,2} 而不是 {2}。 */
      assert(/^\s*\d{1,2}\.\s/.test(line), `每行都以序号开头：${JSON.stringify(line)}`)
      // 按「序号 + 词」成对计数；不用 split（会吞掉序号前的空格）
      const wordCount = [...line.matchAll(/\d{1,2}\.\s+([a-z]+)/g)].length
      assert(wordCount === 2, `每行恰好 2 个词（实际 ${wordCount}）：${JSON.stringify(line)}`)
    }
    // 编号格式能被自己解析回来
    equal(parseRecoveryCode(text).words, words, '格式化后的文本能被解析回原词序列')
    equal(normalizeRecoveryInput(text).length, 12, '归一化后正好 12 个词（序号被剥掉）')
  }

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S8.2 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S8.2 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
