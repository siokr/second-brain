/**
 * 30 天免密解锁的会话存储（D31 偏好 2）。
 *
 * ## 这里存的是什么
 *
 * 主密钥（masterKey）用 `safeStorage` 加密后落盘，附带过期时间。
 * `safeStorage` 在 Windows 下走 DPAPI，密文绑定「这台机器 + 这个用户 + 这个 userData」——
 * 拷到别的机器或别的用户下解不开（D30 已验证过同样的性质）。
 *
 * ## 为什么可以接受这个攻击面（诚实记录）
 *
 * 把主密钥在磁盘上留 30 天，等于把「保险库」的强度从「知道主密码」
 * 降到「能登录这个 Windows 账号」。这是**用户明确选定的**（偏好 2），
 * 理由是不想每次开应用都输密码。所以：
 * - 它不削弱**跨机器**的安全性（DPAPI 绑机器）
 * - 它确实削弱了**同机器同用户**下的安全性：能登进这个账号的人能读到解密后的数据
 * - 界面必须让用户能随时「立即锁定」，且锁定后会话被删除
 *
 * ## 三条实现纪律
 *
 * 1. **过期即失效**：读的时候比对 `expiresAt`，过期的会话直接删掉，不返回密钥
 * 2. **锁定即删除**：`lock()` 必须把会话文件删掉，不能只清内存——
 *    否则用户点了「锁定」，重开应用又自动解开了，那是个假的锁定
 * 3. **safeStorage 不可用时拒绝保存**：宁可让用户每次输密码，
 *    也不能把主密钥明文写盘（同 AiConfigStore 的处理）
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

/** 30 天（D31 偏好 2） */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** 与 AiConfigStore 同一个接口形状，便于测试替身 */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(cipher: Buffer): string
}

interface StoredSession {
  version: 1
  /** base64(safeStorage.encryptString(masterKey.toString('base64'))) */
  keyCipher: string
  /** 过期时间（epoch ms） */
  expiresAt: number
  /** 创建时间，界面用来显示「还剩几天」 */
  createdAt: number
}

export interface SessionInfo {
  /** 剩余天数（向上取整）；已过期返回 0 */
  daysLeft: number
  expiresAt: number
}

export class VaultSessionStore {
  private readonly file: string
  private readonly safeStorage: SafeStorageLike

  constructor(userDataDir: string, safeStorage: SafeStorageLike) {
    this.file = join(userDataDir, 'vault-session.json')
    this.safeStorage = safeStorage
  }

  get path(): string {
    return this.file
  }

  /**
   * 保存会话。`masterKey` 会被立刻拷贝一份再加密，
   * 不持有调用方的引用（避免调用方 fill(0) 之后我们存了个空）。
   */
  async save(masterKey: Buffer, now = Date.now()): Promise<SessionInfo> {
    if (!this.safeStorage.isEncryptionAvailable()) {
      // 宁可让用户每次输密码，也不把主密钥明文写盘
      throw new Error('系统安全存储不可用（safeStorage），无法启用 30 天免密。请每次输入主密码。')
    }
    const expiresAt = now + SESSION_TTL_MS
    const stored: StoredSession = {
      version: 1,
      keyCipher: this.safeStorage
        .encryptString(Buffer.from(masterKey).toString('base64'))
        .toString('base64'),
      expiresAt,
      createdAt: now
    }
    await this.writeAtomic(stored)
    return { daysLeft: SESSION_TTL_MS / 86400000, expiresAt }
  }

  /**
   * 读取会话并解出主密钥。
   * 过期的会话会被**删掉**并返回 null——不能留着，
   * 否则用户以为过期了，下次却还能用。
   */
  async restore(now = Date.now()): Promise<Buffer | null> {
    let raw: string
    try {
      raw = await readFile(this.file, 'utf8')
    } catch {
      return null
    }

    let stored: StoredSession
    try {
      stored = JSON.parse(raw) as StoredSession
      if (stored.version !== 1 || typeof stored.keyCipher !== 'string' || typeof stored.expiresAt !== 'number') {
        throw new Error('shape')
      }
    } catch {
      // 文件坏了：删掉，当作没有会话。不抛错——启动时抛错会挡住整个应用
      await this.clear()
      return null
    }

    if (stored.expiresAt <= now) {
      await this.clear()
      return null
    }

    if (!this.safeStorage.isEncryptionAvailable()) return null

    try {
      const plain = this.safeStorage.decryptString(Buffer.from(stored.keyCipher, 'base64'))
      return Buffer.from(plain, 'base64')
    } catch {
      // 解不开 = 换了机器/用户，或文件被篡改。删掉重来
      await this.clear()
      return null
    }
  }

  /** 只读状态（不解密），给界面显示「还剩 N 天」 */
  async info(now = Date.now()): Promise<SessionInfo | null> {
    let raw: string
    try {
      raw = await readFile(this.file, 'utf8')
    } catch {
      return null
    }
    try {
      const stored = JSON.parse(raw) as StoredSession
      if (stored.expiresAt <= now) return null
      return {
        daysLeft: Math.ceil((stored.expiresAt - now) / 86400000),
        expiresAt: stored.expiresAt
      }
    } catch {
      return null
    }
  }

  /** 锁定 = 删除会话文件。只清内存不算锁定 */
  async clear(): Promise<void> {
    await unlink(this.file).catch(() => undefined)
  }

  private async writeAtomic(stored: StoredSession): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${randomBytes(4).toString('hex')}.tmp`
    await writeFile(tmp, `${JSON.stringify(stored, null, 2)}\n`, 'utf8')
    try {
      await rename(tmp, this.file)
    } catch (err) {
      await unlink(tmp).catch(() => undefined)
      throw err
    }
  }
}
