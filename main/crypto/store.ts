/**
 * 保险库元数据的落盘（`<userData>/vault.json`）。
 *
 * ## v2 结构：两层密钥链（2026-11-03 用户确认改造）
 *
 * v1 是 `masterKey = scrypt(密码, salt)`——密码直接决定主密钥。
 * 那个结构**无法支持恢复码**：恢复码是另一串字符，派生出的密钥解不开任何数据。
 * 实测探针验证过：拿恢复码当密码去派生，加密内容一律解不开。
 *
 * v2 改成：
 *
 *   随机 masterKey（32 字节，永不改变）
 *        ↑ 被包裹两次
 *   KEK_password = scrypt(密码, saltP)  ─┐
 *   KEK_recovery = HKDF(恢复码熵)       ─┴→ 都能解开同一个 masterKey
 *
 * 好处：
 * - **改密码不重加密数据**：只重新包裹 masterKey
 * - **恢复码真能救命**：它是通向同一把 masterKey 的另一条路
 * - masterKey 与用户输入无关，熵永远是满的
 *
 * 代价（诚实记录）：masterKey 现在**必须**被包裹后落盘。
 * 包裹它的两个 KEK 里，密码那条走 scrypt（用户密码熵低，必须慢 KDF），
 * 恢复码那条走 HKDF（88 bit 熵已足够，慢 KDF 只是让恢复多等 0.3 秒）。
 *
 * ## 落盘纪律（v1 就有的，v2 更重要）
 *
 * - **只**存解开 masterKey 所需的公开参数，masterKey 本身绝不裸存
 * - 写文件用「临时文件 + rename」：直接 writeFile 时崩溃会留下半个 JSON，
 *   而半个 JSON 意味着**库再也解不开了**
 * - 文件损坏时**绝不**当成「还没初始化」，否则会覆盖 salt/包裹块 → 全库报废
 */
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { RecoveryError, VaultError } from './errors'
import { KDF, deriveKey, newSalt } from './kdf'
import { newBranchKey } from './keys'
import { openBytes, sealBytes } from './box'
import { generateRecoveryCode, parseRecoveryCode, recoveryKeyFromEntropy } from './recovery'

/** 当前 meta 版本。v2 = 两层密钥链 */
export const META_VERSION = 2

export interface VaultMetaV2 {
  version: 2
  kdf: 'scrypt'
  kdfParams: { N: number; r: number; p: number; keyLen: number }
  /** 密码派生 KEK 用的 salt（base64） */
  salt: string
  /** 被密码 KEK 包裹的 masterKey（base64，含 iv|tag|cipher） */
  wrappedByPassword: string
  /** 被恢复码 KEK 包裹的 masterKey */
  wrappedByRecovery: string
  /** 主密钥校验块：区分「密码错」与「数据坏」 */
  checkBlock: string
  createdAt: number
  updatedAt: number
}

/** 兼容读：v1 只有一层（无恢复码） */
export interface VaultMetaV1 {
  version: 1
  kdf: 'scrypt'
  kdfParams: { N: number; r: number; p: number; keyLen: number }
  salt: string
  checkBlock: string
  createdAt: number
  updatedAt: number
}

export type VaultMeta = VaultMetaV2 | VaultMetaV1

/** 包裹 masterKey 时用的 AAD，两个 KEK 各自不同（域分离） */
const AAD_BY_PASSWORD = Buffer.from('second-brain:master-key:password:v1', 'utf8')
const AAD_BY_RECOVERY = Buffer.from('second-brain:master-key:recovery:v1', 'utf8')

const CHECK_LABEL = 'second-brain:master-key-check:v1'

function makeCheckBlock(masterKey: Buffer): string {
  return sealBytes(masterKey, Buffer.from(CHECK_LABEL, 'utf8'), Buffer.from('master-check', 'utf8')).toString(
    'base64'
  )
}

function verifyCheckBlock(masterKey: Buffer, block: string): void {
  let plain: Buffer
  try {
    plain = openBytes(masterKey, Buffer.from(block, 'base64'), Buffer.from('master-check', 'utf8'))
  } catch {
    throw new VaultError('BAD_PASSWORD', '主密码不正确。')
  }
  if (plain.toString('utf8') !== CHECK_LABEL) {
    throw new VaultError('BAD_PASSWORD', '主密码不正确。')
  }
}

export interface InitializedVault {
  masterKey: Buffer
  /** 首次初始化才生成的恢复码；用户必须抄下来 */
  recovery: { words: string[]; text: string }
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
      if (parsed.version !== 1 && parsed.version !== 2) throw new Error('version')
      if (parsed.kdf !== 'scrypt' || !parsed.salt || !parsed.checkBlock) throw new Error('shape')
      if (parsed.version === 2 && (!parsed.wrappedByPassword || !parsed.wrappedByRecovery)) {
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

  private kdfParams(): VaultMetaV2['kdfParams'] {
    return { N: KDF.N, r: KDF.r, p: KDF.p, keyLen: KDF.keyLen }
  }

  /**
   * 首次设置主密码：生成随机 masterKey + 恢复码，两个 KEK 各包裹一次。
   *
   * masterKey 是**随机生成**的，不是从密码派生——这正是恢复码能工作的原因。
   */
  async initialize(password: string): Promise<InitializedVault> {
    if (await this.exists()) {
      throw new VaultError('INTERNAL', '保险库已初始化过，不能再设置一次主密码。')
    }

    const masterKey = newBranchKey() // 32 字节随机
    const salt = newSalt()
    const passwordKek = await deriveKey(password, salt)

    const recovery = generateRecoveryCode()
    const { entropy } = parseRecoveryCode(recovery.text)
    const recoveryKek = recoveryKeyFromEntropy(entropy)

    const ts = Date.now()
    await this.writeAtomic({
      version: META_VERSION,
      kdf: 'scrypt',
      kdfParams: this.kdfParams(),
      salt: salt.toString('base64'),
      wrappedByPassword: sealBytes(passwordKek, masterKey, AAD_BY_PASSWORD).toString('base64'),
      wrappedByRecovery: sealBytes(recoveryKek, masterKey, AAD_BY_RECOVERY).toString('base64'),
      checkBlock: makeCheckBlock(masterKey),
      createdAt: ts,
      updatedAt: ts
    })

    passwordKek.fill(0)
    recoveryKek.fill(0)
    return { masterKey, recovery }
  }

  /**
   * 用主密码解锁，返回 masterKey。
   * 密码错 → `BAD_PASSWORD`（这一步只有密码一个变量，判定可靠）。
   */
  async unlock(password: string): Promise<Buffer> {
    const meta = await this.read()
    if (!meta) {
      throw new VaultError('NO_KEY', '还没有设置主密码，请先在保险库里设置。')
    }
    const salt = Buffer.from(meta.salt, 'base64')
    const kek = await deriveKey(password, salt)

    try {
      if (meta.version === 1) {
        // v1：密码直接派生主密钥
        verifyCheckBlock(kek, meta.checkBlock)
        return kek
      }

      let masterKey: Buffer
      try {
        masterKey = openBytes(kek, Buffer.from(meta.wrappedByPassword, 'base64'), AAD_BY_PASSWORD)
      } catch {
        // 解不开包裹块 = 密码错（这一步只有密码一个变量）
        throw new VaultError('BAD_PASSWORD', '主密码不正确。')
      }
      verifyCheckBlock(masterKey, meta.checkBlock)
      return masterKey
    } finally {
      // v1 下 kek 就是 masterKey，不能清零；v2 下必须清零
      if (meta.version === 2) kek.fill(0)
    }
  }

  /**
   * 用恢复码解锁，返回 masterKey。
   *
   * 恢复码错 → `BAD_PASSWORD`，但错误信息必须与「密码错」区分开：
   * 用户手里拿的是纸，需要知道该重抄还是该换条路。
   */
  async unlockWithRecoveryCode(input: string): Promise<Buffer> {
    const meta = await this.read()
    if (!meta) {
      throw new VaultError('NO_KEY', '还没有设置主密码，请先在保险库里设置。')
    }
    if (meta.version === 1) {
      throw new VaultError(
        'NO_KEY',
        '这个保险库是旧版本，没有设置恢复码。只能用主密码解锁。'
      )
    }

    // parseRecoveryCode 会把「词数不对 / 有不认识的词 / 校验位不符」分开报
    const { entropy } = parseRecoveryCode(input)
    const kek = recoveryKeyFromEntropy(entropy)

    try {
      try {
        return openBytes(kek, Buffer.from(meta.wrappedByRecovery, 'base64'), AAD_BY_RECOVERY)
      } catch {
        throw new RecoveryError('BAD_PASSWORD', '恢复码不正确。')
      }
    } finally {
      kek.fill(0)
      entropy.fill(0)
    }
  }

  /**
   * 改主密码：只重新包裹 masterKey，**不重加密任何数据**。
   * 恢复码那条路径不受影响，继续可用。
   */
  async changePassword(oldPassword: string, newPassword: string): Promise<void> {
    const meta = await this.read()
    if (!meta) throw new VaultError('NO_KEY', '还没有设置主密码。')
    if (meta.version === 1) {
      throw new VaultError('INTERNAL', '旧版本保险库不能直接改密码，请先升级。')
    }

    const masterKey = await this.unlock(oldPassword)
    const salt = newSalt()
    const newKek = await deriveKey(newPassword, salt)

    await this.writeAtomic({
      ...meta,
      salt: salt.toString('base64'),
      wrappedByPassword: sealBytes(newKek, masterKey, AAD_BY_PASSWORD).toString('base64'),
      updatedAt: Date.now()
    })

    masterKey.fill(0)
    newKek.fill(0)
  }

  /**
   * 用恢复码重设主密码。
   * 恢复码保持不变——用户已经抄下来了，换成新的会让他手上那张纸作废。
   */
  async resetPasswordWithRecoveryCode(recoveryInput: string, newPassword: string): Promise<void> {
    const meta = await this.read()
    if (!meta) throw new VaultError('NO_KEY', '还没有设置主密码。')
    if (meta.version === 1) {
      throw new VaultError('NO_KEY', '这个保险库是旧版本，没有恢复码。')
    }

    const masterKey = await this.unlockWithRecoveryCode(recoveryInput)
    const salt = newSalt()
    const newKek = await deriveKey(newPassword, salt)

    await this.writeAtomic({
      ...meta,
      salt: salt.toString('base64'),
      wrappedByPassword: sealBytes(newKek, masterKey, AAD_BY_PASSWORD).toString('base64'),
      updatedAt: Date.now()
    })

    masterKey.fill(0)
    newKek.fill(0)
  }

  /** 直接写入一份 meta（迁移 / 测试用） */
  async write(meta: VaultMeta): Promise<void> {
    await this.writeAtomic(meta)
  }
}
