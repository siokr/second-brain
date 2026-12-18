/**
 * 保险库门面：把「主密码 / 主密钥 / 分支密钥 / 字段密封」串成一条链（D31）。
 *
 * 这一层**不碰 Electron**，所以验收脚本能脱离 GUI 直接跑。
 * 30 天免密解锁（safeStorage）是 S8.3 的事，不在这里。
 *
 * 加密判定**不在这一层**：这里只回答「给我 branchId/entryId/字段名，我把它密封/打开」。
 * 「哪些分支该加密」属于数据层（entry.security），归 S8.4 的仓储接线。
 * 分开的理由：密码学正确性可以被穷举测试，而「哪些该加密」是业务判断，
 * 两者混在一起时，测试会变得又慢又说不清到底在测什么。
 */
import type { Database } from '../db/database'
import { isSealed, openText, sealText, fieldAad } from './box'
import { VaultError } from './errors'
import { newBranchKey, unwrapBranchKey, wrapBranchKey } from './keys'
import { VaultStore } from './store'

export class Vault {
  private readonly store: VaultStore
  private readonly db: Database
  private masterKey: Buffer | null = null
  private readonly branchKeys = new Map<string, { wrapped: string; key: Buffer }>()

  constructor(store: VaultStore, db: Database) {
    this.store = store
    this.db = db
  }

  private lockCount = 0

  get lockEpoch(): number {
    return this.lockCount
  }

  get unlocked(): boolean {
    return this.masterKey !== null
  }

  get metaPath(): string {
    return this.store.path
  }

  async isInitialized(): Promise<boolean> {
    return this.store.exists()
  }

  /**
   * 首次设置主密码；成功后自动处于解锁状态。
   *
   * **返回值里的恢复码必须交给用户抄下来**——它是忘记密码时唯一能救数据的东西。
   * 这里不落盘、不缓存、不打日志：恢复码只在这一个返回值里出现一次。
   * 界面必须强制用户确认「已抄下」才能继续（S8.3）。
   */
  async initialize(password: string): Promise<{ recovery: { words: string[]; text: string } }> {
    const result = await this.store.initialize(password)
    this.masterKey = result.masterKey
    this.branchKeys.clear()
    return { recovery: result.recovery }
  }

  /** 解锁；密码错抛 `BAD_PASSWORD`，且**不会**把错误密码留在内存里 */
  async unlock(password: string): Promise<void> {
    const key = await this.store.unlock(password)
    this.masterKey = key
    this.branchKeys.clear()
  }

  /**
   * 用恢复码解锁。
   * 恢复码抄错时错误信息会指出「第几个词」，用户能逐词核对。
   */
  async unlockWithRecoveryCode(input: string): Promise<void> {
    const key = await this.store.unlockWithRecoveryCode(input)
    this.masterKey = key
    this.branchKeys.clear()
  }

  /** 改主密码：只重新包裹主密钥，不重加密数据 */
  async changePassword(oldPassword: string, newPassword: string): Promise<void> {
    await this.store.changePassword(oldPassword, newPassword)
  }

  /** 用恢复码重设主密码；恢复码本身不变（用户手上那张纸继续有效） */
  async resetPasswordWithRecoveryCode(recoveryInput: string, newPassword: string): Promise<void> {
    await this.store.resetPasswordWithRecoveryCode(recoveryInput, newPassword)
  }

  /** 锁上：主密钥与所有缓存的分支密钥立刻抹掉 */
  lock(): void {
    this.lockCount += 1
    if (this.masterKey) this.masterKey.fill(0)
    this.masterKey = null
    for (const { key } of this.branchKeys.values()) key.fill(0)
    this.branchKeys.clear()
  }

  /**
   * 导出主密钥的一份**拷贝**，仅供「30 天免密」把它加密存盘用（S8.3）。
   *
   * 返回的是拷贝而不是内部引用：调用方拿它去加密落盘后可以自己 fill(0)，
   * 不会把 Vault 内部那把抹掉。反过来如果直接给引用，
   * 调用方一清零，保险库就在解锁状态下突然不能解密了，而且极难排查。
   */
  exportMasterKey(): Buffer {
    return Buffer.from(this.requireMaster())
  }

  /** 从会话恢复：把外部解出的主密钥装进 Vault（不解密码） */
  adoptMasterKey(masterKey: Buffer): void {
    if (masterKey.length !== 32) {
      throw new VaultError('INTERNAL', '会话里的主密钥长度不对，已忽略。')
    }
    if (this.masterKey) this.masterKey.fill(0)
    this.masterKey = Buffer.from(masterKey)
    this.branchKeys.clear()
  }

  private requireMaster(): Buffer {
    if (!this.masterKey) {
      throw new VaultError('NO_KEY', '保险库已锁定，请先输入主密码解锁。')
    }
    return this.masterKey
  }

  /** 读 `branch.crypto_ref`（不解包） */
  private readCryptoRef(branchId: string): string | null {
    const row = this.db
      .prepare('SELECT crypto_ref AS cryptoRef FROM branch WHERE id = :id AND deleted_at IS NULL')
      .get<{ cryptoRef: string | null }>({ id: branchId })
    if (!row) throw new VaultError('NO_KEY', `分支不存在：${branchId}`)
    return row.cryptoRef ?? null
  }

  /**
   * 取分支密钥；分支还没有密钥时**新建并落盘**。
   *
   * 密钥用分支自己的 id 做 AAD 包裹，所以把 A 分支的 `crypto_ref` 拷到 B 分支上，
   * 解包必然失败——这一条在 verify-s81 里有断言守着。
   *
   * **写入是条件写，不是盲写**：`WHERE crypto_ref IS NULL`。
   * 起因是一次真实的 TOCTOU 探针（`tmp/probe-race2.mjs`）：两个进程都先读到
   * `crypto_ref = NULL`，各自生成一把密钥，后写的覆盖先写的——先写的那半边条目
   * 用最终落盘的密钥**永远解不开**，而且没有任何报错，是静默数据丢失。
   * 现在的做法：写不进去（changes === 0）就说明别人先写了，回头读他的那把，
   * 而不是用自己这把去覆盖。这样多进程/并发调用都安全。
   */
  ensureBranchKey(branchId: string): Buffer {
    const master = this.requireMaster()
    const wrapped = this.readCryptoRef(branchId)
    const cached = this.branchKeys.get(branchId)
    // 创建分支密钥也可能随仓储事务回滚。只复用与当前库记录对应的缓存。
    if (cached) {
      if (cached.wrapped === wrapped) return cached.key
      cached.key.fill(0)
      this.branchKeys.delete(branchId)
    }

    if (wrapped) {
      const key = unwrapBranchKey(master, branchId, wrapped)
      this.branchKeys.set(branchId, { wrapped, key })
      return key
    }

    const key = newBranchKey()
    try {
      const ref = wrapBranchKey(master, branchId, key)
      // 条件写：只有 crypto_ref 还是空的时候才写得进去
      const result = this.db
        .prepare(
          'UPDATE branch SET crypto_ref = :ref, updated_at = :ts WHERE id = :id AND crypto_ref IS NULL'
        )
        .run({ ref, ts: Date.now(), id: branchId })

      if (result.changes === 0) {
        // 别人先写了：用他那一把，绝不用自己的覆盖
        const winner = this.readCryptoRef(branchId)
        if (!winner) {
          // 既写不进去、又读不到——分支被删了或被别的事务锁着
          throw new VaultError('NO_KEY', `无法为分支建立密钥：分支 ${branchId} 当前不可写。`)
        }
        const existing = unwrapBranchKey(master, branchId, winner)
        this.branchKeys.set(branchId, { wrapped: winner, key: existing })
        return existing
      }

      this.branchKeys.set(branchId, { wrapped: ref, key })
      return key
    } finally {
      // 只有收进缓存的密钥会由 lock() 清理，其余候选密钥在这里擦除。
      if (this.branchKeys.get(branchId)?.key !== key) key.fill(0)
    }
  }

  /** 已加密的分支名（只读，给界面画锁用；不解锁也能知道哪些分支有密钥） */
  listEncryptedBranchIds(): string[] {
    return this.db
      .prepare('SELECT id FROM branch WHERE crypto_ref IS NOT NULL AND deleted_at IS NULL ORDER BY id')
      .all<{ id: string }>()
      .map((row) => row.id)
  }

  /**
   * 密封一个字段值。
   * `field` 是字段名（`body_md` / `title` / `fields.<key>`），必须与解开时完全一致。
   */
  sealField(branchId: string, entryId: string, field: string, plain: string): string {
    const key = this.ensureBranchKey(branchId)
    return sealText(key, plain, fieldAad([branchId, entryId, field]))
  }

  /**
   * 打开一个字段值。
   * 没有 `sbenc:v1:` 前缀的值原样返回——库里的明文与密文可以共存，
   * 这样 S8.4 的迁移可以做到「逐条迁移、随时中断」而不需要停机。
   */
  openField(branchId: string, entryId: string, field: string, value: string): string {
    if (!isSealed(value)) return value
    const key = this.ensureBranchKey(branchId)
    return openText(key, value, fieldAad([branchId, entryId, field]))
  }

  /** 这个字符串看起来是不是密文（界面判断「▣ 已加密」用它，不需要解锁） */
  static isSealed(value: string): boolean {
    return isSealed(value)
  }
}

export { VaultStore } from './store'
export { SEALED_PREFIX, fieldAad, isSealed, openText, sealText } from './box'
export { BRANCH_KEY_BYTES, newBranchKey, unwrapBranchKey, wrapBranchKey } from './keys'
export { VaultError, describeVaultError, type VaultErrorCode } from './errors'
export { KDF, deriveKey, newSalt } from './kdf'

/* fields 列的按 key 密封（S8.1 决定）：见 fields.ts 顶部注释里的选型理由 */
export {
  countSealed,
  openFieldValue,
  openFields,
  sealFieldValue,
  sealFields
} from './fields'
