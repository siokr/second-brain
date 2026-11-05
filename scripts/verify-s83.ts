/**
 * S8.3 验收：30 天免密会话（D31 偏好 2）。
 *
 * 这个切片新增的最大攻击面是「主密钥在磁盘上留 30 天」。
 * 所以断言重点不是「能存能取」，而是**它什么时候必须失效**：
 *
 *   ① 过期必须失效，且过期的会话文件要被删掉（不能留着下次还能用）
 *   ② 锁定必须删除会话文件（只清内存 = 假锁定）
 *   ③ safeStorage 不可用时拒绝保存（宁可每次输密码，不写明文主密钥）
 *   ④ 换了机器/用户（解不开密文）必须清掉并当作没有会话
 *   ⑤ 会话文件里不得出现主密钥明文
 *   ⑥ 损坏的会话文件不能让应用起不来（启动路径不能抛错）
 *
 * 这些都不是「跑得通」能证明的，所以每条都构造对应的坏情况。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { SESSION_TTL_MS, VaultSessionStore, type SafeStorageLike } from '../main/vault/session'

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

/**
 * 假 safeStorage：用固定密钥做 AES-GCM，模拟 DPAPI 的「绑机器」性质。
 * 换一把 key 就等于换了机器——这是 ④ 的测试手段。
 */
function fakeSafeStorage(options?: { available?: boolean; key?: Buffer; failDecrypt?: boolean }): SafeStorageLike {
  const available = options?.available ?? true
  const key = options?.key ?? Buffer.alloc(32, 7)
  return {
    isEncryptionAvailable: () => available,
    encryptString(plain: string): Buffer {
      const { createCipheriv } = require('node:crypto') as typeof import('node:crypto')
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), body])
    },
    decryptString(cipher: Buffer): string {
      if (options?.failDecrypt) throw new Error('decrypt failed')
      const { createDecipheriv } = require('node:crypto') as typeof import('node:crypto')
      const iv = cipher.subarray(0, 12)
      const tag = cipher.subarray(12, 28)
      const body = cipher.subarray(28)
      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
    }
  }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s83-'))

  /* ── 1.	⑤ 会话文件里不得有主密钥明文 ─────────────────── */
  {
    const store = new VaultSessionStore(join(dir, 'b'), fakeSafeStorage())
    const masterKey = randomBytes(32)
    await store.save(masterKey)

    const raw = readFileSync(store.path, 'utf8')
    const hex = masterKey.toString('hex')
    const base64 = masterKey.toString('base64')

    assert(!raw.includes(hex), '⑤ 会话文件里不得出现主密钥的 hex')
    assert(!raw.includes(base64), '⑤ 会话文件里不得出现主密钥的 base64')
    // 反向自检：明文写入时这条断言确实会红（用同样的检查手段查一个真实存在的字段）
    assert(raw.includes('keyCipher'), '会话文件里确实有 keyCipher 字段（说明上面的检查不是空转）')
  }

  /* ── 2.	存 → 取，主密钥完整回来 ────────────────────────── */
  {
    const store = new VaultSessionStore(join(dir, 'a'), fakeSafeStorage())
    const masterKey = randomBytes(32)

    const info = await store.save(masterKey)
    equal(Math.round(info.daysLeft), 30, '免密有效期 30 天（D31 偏好 2）')
    assert(existsSync(store.path), '会话文件已落盘')

    const restored = await store.restore()
    assert(restored !== null, '能读回会话')
    assert(restored!.equals(masterKey), '读回的主密钥与存入的一致')

    const status = await store.info()
    assert(status !== null, 'info() 能读到剩余天数')
    assert(status!.daysLeft > 0 && status!.daysLeft <= 30, '剩余天数在 0–30 之间')
  }

  /* ── 3.	② 锁定必须删除文件，不能只清内存 ───────────────
   * **必须排在「过期」用例之前**：过期用例内部也会调 clear()，
   * 如果先跑过期，clear() 的变异会被过期断言抢先抓住，
   * 「clear 是否真的删文件」这条就永远证明不了（真实踩到的顺序问题）。
   */
  {
    const store = new VaultSessionStore(join(dir, 'd'), fakeSafeStorage())
    await store.save(randomBytes(32))
    assert(existsSync(store.path), '锁定前文件存在')

    await store.clear()
    assert(!existsSync(store.path), '② clear() 后会话文件必须不存在')
    equal(await store.restore(), null, '② 锁定后无法恢复（否则是假锁定）')
  }

  /* ── 4.	① 过期必须失效，且文件被删掉 ─────────────────── */
  {
    const store = new VaultSessionStore(join(dir, 'c'), fakeSafeStorage())
    const masterKey = randomBytes(32)
    await store.save(masterKey, 1_000_000)

    // 还没到期
    const before = await store.restore(1_000_000 + SESSION_TTL_MS - 1000)
    assert(before !== null, '到期前 1 秒仍可恢复')

    // 刚过期
    const after = await store.restore(1_000_000 + SESSION_TTL_MS + 1)
    equal(after, null, '① 过期后 restore() 必须返回 null')
    assert(!existsSync(store.path), '① 过期的会话文件必须被删掉（不能留着下次还能用）')

    // info() 也要报没有会话
    equal(await store.info(1_000_000 + SESSION_TTL_MS + 1), null, '① 过期后 info() 返回 null')
  }

  /* ── 5.	③ safeStorage 不可用时拒绝保存 ────────────────── */
  {
    const store = new VaultSessionStore(join(dir, 'e'), fakeSafeStorage({ available: false }))
    const err = await rejects(
      () => store.save(randomBytes(32)),
      '③ safeStorage 不可用时必须拒绝保存（宁可每次输密码，也不写明文主密钥）'
    )
    assert(err instanceof Error && /安全存储|safeStorage/.test(err.message), '③ 报错要说清是安全存储不可用')
    assert(!existsSync(store.path), '③ 拒绝保存时不得留下文件')
  }

  /* ── 6.	④ 换机器（解不开）必须清掉并当作没有会话 ────── */
  {
    const dirF = join(dir, 'f')
    const machineA = new VaultSessionStore(dirF, fakeSafeStorage({ key: Buffer.alloc(32, 1) }))
    await machineA.save(randomBytes(32))

    // 同一个文件，换一把 key = 换机器
    const machineB = new VaultSessionStore(dirF, fakeSafeStorage({ key: Buffer.alloc(32, 2) }))
    const restored = await machineB.restore()
    equal(restored, null, '④ 换了机器（解不开密文）必须返回 null')
    assert(!existsSync(dirF + '/vault-session.json'), '④ 解不开的会话文件必须删掉')
  }

  /* ── 7.	④ 变体：decryptString 抛错（文件被篡改）──────── */
  {
    const store = new VaultSessionStore(join(dir, 'g'), fakeSafeStorage({ failDecrypt: true }))
    // 手写一份形状正确但解不开的文件
    await store.save(randomBytes(32)).catch(() => undefined)
    const restored = await store.restore()
    equal(restored, null, '④ 解不开时返回 null 而不是抛错')
  }

  /* ── 8.	⑥ 损坏的会话文件不能让启动失败 ───────────────── */
  {
    const dirH = join(dir, 'h')
    const store = new VaultSessionStore(dirH, fakeSafeStorage())
    await store.save(randomBytes(32))
    // 破坏文件
    writeFileSync(store.path, '{ this is not json', 'utf8')

    /* 关键：restore 不能抛错（启动路径），只返回 null 并清掉。
     * 必须包 try/catch 而不是直接 await ——否则实现抛错时测试直接崩掉，
     * 报的是 SyntaxError 而不是「这条性质被破坏」，变异测试也就对不上。 */
    let restored: Buffer | null = null
    let threw: unknown = null
    try {
      restored = await store.restore()
    } catch (err) {
      threw = err
    }
    assert(
      threw === null,
      `⑥ 损坏的会话文件不能让 restore() 抛错（否则应用启动就崩了）——实际抛出：${
        threw instanceof Error ? threw.message : String(threw)
      }`
    )
    equal(restored, null, '⑥ 损坏的会话文件必须返回 null 而不是抛错（否则应用起不来）')
    assert(!existsSync(store.path), '⑥ 损坏的文件被清掉了')
  }

  /* ── 9.	⑥ 变体：形状对但字段缺失 ─────────────────────── */
  {
    const dirI = join(dir, 'i')
    const store = new VaultSessionStore(dirI, fakeSafeStorage())
    const bad = [
      { version: 1 },
      { version: 2, keyCipher: 'x', expiresAt: Date.now() + 1000 },
      { version: 1, keyCipher: 123, expiresAt: Date.now() + 1000 },
      { version: 1, keyCipher: 'x', expiresAt: 'soon' }
    ]
    for (const [index, payload] of bad.entries()) {
      const p = join(dirI, 'vault-session.json')
      const fs = await import('node:fs/promises')
      await fs.mkdir(dirI, { recursive: true })
      await fs.writeFile(p, JSON.stringify(payload), 'utf8')
      const restored = await store.restore()
      equal(restored, null, `⑥ 形状不对的会话（第 ${index + 1} 种）必须返回 null`)
    }
  }

  /* ── 10.	没有会话文件时安静返回 null ─────────────────── */
  {
    const store = new VaultSessionStore(join(dir, 'j'), fakeSafeStorage())
    equal(await store.restore(), null, '没有会话文件时返回 null（不抛错）')
    equal(await store.info(), null, '没有会话文件时 info() 返回 null')
  }

  /* ── 11.	过期时间不会被调用方篡改 ─────────────────────── */
  {
    const store = new VaultSessionStore(join(dir, 'k'), fakeSafeStorage())
    const now = 5_000_000
    await store.save(randomBytes(32), now)

    const raw = JSON.parse(readFileSync(store.path, 'utf8')) as { expiresAt: number; createdAt: number }
    equal(raw.expiresAt, now + SESSION_TTL_MS, '过期时间 = 保存时刻 + 30 天')
    equal(raw.createdAt, now, '创建时间 = 传入的 now')
  }

  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S8.3 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S8.3 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
