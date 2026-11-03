/**
 * 保险库元数据的落盘（`<userData>/vault.json`）。
 *
 * 这里**只**存「解开主密钥所需的公开参数」：salt、KDF 参数、校验块、版本。
 * 主密钥本身绝不落盘（30 天免密解锁走 safeStorage，是 S8.3 的事）。
 *
 * 写文件用「临时文件 + rename」：直接 `writeFile` 时断电/崩溃会留下半个 JSON，
 * 而半个 JSON 意味着**你的库再也解不开了**——这不是理论风险，是最容易忽略的一条。
 */
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { VaultError } from './errors'
import { KDF, deriveKey, newSalt } from './kdf'
import { makeCheckBlock, verifyCheckBlock } from './keys'

export interface VaultMeta {
  version: 1
  kdf: 'scrypt'
  kdfParams: { N: number; r: number; p: number; keyLen: number }
  /** base64 */
  salt: string
  /** base64，主密钥正确性校验块 */
  checkBlock: string
  createdAt: number
  updatedAt: number
}

export class VaultStore {
  private readonly file: string

  constructor(userDataDir: string) {
    this.file = join(userDataDir, 'vault.json')
  }

  get path(): string {
    return this.file
  }

  async exists(): Promise<boolean> {
    try {
      await readFile(this.file, 'utf8')
      return true
    } catch {
      return false
    }
  }

  async read(): Promise<VaultMeta | null> {
    let raw: string
    try {
      raw = await readFile(this.file, 'utf8')
    } catch {
      return null
    }
    try {
      const parsed = JSON.parse(raw) as VaultMeta
      if (parsed.version !== 1 || parsed.kdf !== 'scrypt' || !parsed.salt || !parsed.checkBlock) {
        throw new Error('shape')
      }
      return parsed
    } catch {
      // 文件在但读不懂：绝不当成「还没初始化」，否则会覆盖掉用户的 salt → 全库报废
      throw new VaultError(
        'BAD_FORMAT',
        '保险库配置文件损坏，无法读取。不要删除它，先备份数据库和这个文件。'
      )
    }
  }

  /** 临时文件 + rename，保证任何时刻磁盘上都是一个完整文件 */
  private async writeAtomic(meta: VaultMeta): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${randomBytes(4).toString('hex')}.tmp`
    await writeFile(tmp, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
    try {
      await rename(tmp, this.file)
    } catch (err) {
      await unlink(tmp).catch(() => undefined)
      throw err
    }
  }

  /**
   * 首次设置主密码：生成 salt，派生主密钥，写入校验块。
   * 已存在时拒绝覆盖——覆盖会让已加密的数据永远解不开。
   */
  async initialize(password: string): Promise<Buffer> {
    if (await this.exists()) {
      throw new VaultError('INTERNAL', '保险库已初始化过，不能再设置一次主密码。')
    }
    const salt = newSalt()
    const masterKey = await deriveKey(password, salt)
    const ts = Date.now()
    await this.writeAtomic({
      version: 1,
      kdf: 'scrypt',
      kdfParams: { N: KDF.N, r: KDF.r, p: KDF.p, keyLen: KDF.keyLen },
      salt: salt.toString('base64'),
      checkBlock: makeCheckBlock(masterKey),
      createdAt: ts,
      updatedAt: ts
    })
    return masterKey
  }

  /**
   * 用主密码解锁，返回主密钥。
   * 密码错 → `BAD_PASSWORD`（这一步只有密码一个变量，判定是可靠的）。
   */
  async unlock(password: string): Promise<Buffer> {
    const meta = await this.read()
    if (!meta) {
      throw new VaultError('NO_KEY', '还没有设置主密码，请先在保险库里设置。')
    }
    const salt = Buffer.from(meta.salt, 'base64')
    const masterKey = await deriveKey(password, salt)
    verifyCheckBlock(masterKey, meta.checkBlock)
    return masterKey
  }

  /** 直接写入一份 meta（改密码 / 恢复 / 测试都走这里） */
  async write(meta: VaultMeta): Promise<void> {
    await this.writeAtomic(meta)
  }
}
