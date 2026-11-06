/**
 * 备份配置的存储（S10）。
 *
 * ## 为什么备份密码要存下来
 *
 * 定时备份是**无人值守**的：凌晨三点不会有用户在场输密码。
 * 但要打包就必须有密码。所以密码必须持久化到某处。
 *
 * ## 为什么用 safeStorage 而不是明文配置文件
 *
 * 和 D30（AI API key）同一个理由：这是「绑定本机的便利凭据」，
 * 不是「应该跨机器携带的东西」。
 * - 明文存：任何能读 userData 的进程都能拿到，等于备份没有加密
 * - safeStorage：绑定这台机器 + 这个 Windows 账号（DPAPI），
 *   拷到别的机器解不开——那时用户需要重新设一次备份密码
 *
 * ## 同时记「上次备份时间」
 *
 * 定时任务靠「今天备份过没有」来决定要不要跑。
 * 这个标记必须落盘，否则每次重启应用都会立刻备份一次。
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

/** 与 AiConfigStore 共用同一个形状，便于替换与测试 */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(cipher: Buffer): string
}

export interface BackupConfig {
  /** 是否启用定时备份 */
  enabled: boolean
  /** 备份时间点（小时 0–23） */
  hour: number
  /** 滚动保留份数 */
  keep: number
  /** 上次成功备份的时刻（epoch ms）；null = 从未备份过 */
  lastBackupAt: number | null
  /** 上次备份是否失败过（界面据此提示） */
  lastError: string | null
  /** 备份密码是否已设置 */
  hasPassword: boolean
}

interface StoredConfig {
  version: 1
  enabled?: boolean
  hour?: number
  keep?: number
  lastBackupAt?: number | null
  lastError?: string | null
  /** base64(safeStorage.encryptString(password)) */
  passwordCipher?: string
}

export const DEFAULT_BACKUP_CONFIG = {
  enabled: true,
  hour: 3,
  keep: 7
} as const

export class BackupConfigStore {
  private readonly file: string
  private readonly safeStorage: SafeStorageLike
  private cache: StoredConfig | null = null

  constructor(userDataDir: string, safeStorage: SafeStorageLike) {
    this.file = join(userDataDir, 'backup-config.json')
    this.safeStorage = safeStorage
  }

  get path(): string {
    return this.file
  }

  private async load(): Promise<StoredConfig> {
    if (this.cache) return this.cache
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw) as Partial<StoredConfig>
      this.cache = {
        version: 1,
        ...(typeof parsed.enabled === 'boolean' ? { enabled: parsed.enabled } : {}),
        ...(typeof parsed.hour === 'number' ? { hour: parsed.hour } : {}),
        ...(typeof parsed.keep === 'number' ? { keep: parsed.keep } : {}),
        ...(typeof parsed.lastBackupAt === 'number' ? { lastBackupAt: parsed.lastBackupAt } : {}),
        ...(typeof parsed.lastError === 'string' || parsed.lastError === null
          ? { lastError: parsed.lastError }
          : {}),
        ...(typeof parsed.passwordCipher === 'string' ? { passwordCipher: parsed.passwordCipher } : {})
      }
    } catch {
      this.cache = { version: 1 }
    }
    return this.cache
  }

  async status(): Promise<BackupConfig> {
    const stored = await this.load()
    return {
      enabled: stored.enabled ?? DEFAULT_BACKUP_CONFIG.enabled,
      hour: stored.hour ?? DEFAULT_BACKUP_CONFIG.hour,
      keep: stored.keep ?? DEFAULT_BACKUP_CONFIG.keep,
      lastBackupAt: stored.lastBackupAt ?? null,
      lastError: stored.lastError ?? null,
      hasPassword: Boolean(stored.passwordCipher)
    }
  }

  /**
   * 保存备份密码。
   * safeStorage 不可用时**拒绝**——宁可让用户手动备份，
   * 也不把备份密码明文写盘（那等于备份没有加密）。
   */
  async savePassword(password: string): Promise<void> {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error(
        '系统安全存储不可用（safeStorage），无法保存备份密码。定时备份需要它，请手动备份或换一台机器。'
      )
    }
    const stored = await this.load()
    const next: StoredConfig = {
      ...stored,
      passwordCipher: this.safeStorage.encryptString(password).toString('base64')
    }
    await this.writeAtomic(next)
    this.cache = next
  }

  /**
   * 取出备份密码。
   * 没有密码 / 解不开时返回 null（调用方据此跳过定时备份并报告原因）。
   */
  async readPassword(): Promise<string | null> {
    const stored = await this.load()
    if (!stored.passwordCipher) return null
    if (!this.safeStorage.isEncryptionAvailable()) return null
    try {
      return this.safeStorage.decryptString(Buffer.from(stored.passwordCipher, 'base64'))
    } catch {
      // 换机器了：解不开。清掉这个标记，让用户重新设置
      const next: StoredConfig = { ...stored }
      delete next.passwordCipher
      await this.writeAtomic(next)
      this.cache = next
      return null
    }
  }

  async clearPassword(): Promise<void> {
    const stored = await this.load()
    const next: StoredConfig = { ...stored }
    delete next.passwordCipher
    await this.writeAtomic(next)
    this.cache = next
  }

  async update(patch: Partial<Pick<BackupConfig, 'enabled' | 'hour' | 'keep'>>): Promise<BackupConfig> {
    const stored = await this.load()
    const next: StoredConfig = { ...stored }
    if (patch.enabled !== undefined) next.enabled = patch.enabled
    if (patch.hour !== undefined) next.hour = Math.max(0, Math.min(23, Math.floor(patch.hour)))
    if (patch.keep !== undefined) next.keep = Math.max(1, Math.min(90, Math.floor(patch.keep)))
    await this.writeAtomic(next)
    this.cache = next
    return this.status()
  }

  /** 记一次备份结果（成功或失败） */
  async recordRun(result: { ok: boolean; at: number; error?: string | null }): Promise<void> {
    const stored = await this.load()
    const next: StoredConfig = {
      ...stored,
      lastBackupAt: result.ok ? result.at : (stored.lastBackupAt ?? null),
      lastError: result.ok ? null : (result.error ?? '未知错误')
    }
    await this.writeAtomic(next)
    this.cache = next
  }

  private async writeAtomic(stored: StoredConfig): Promise<void> {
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

/**
 * 判断「今天该不该备份」。
 *
 * 三条规则，所以定时与退出补备份可以共用同一个判断：
 * 1. 没启用 → 不备份
 * 2. 从未备份过 → **立刻备份**（新用户不该等一天）
 * 3. 上次备份不在今天，且已过设定时间点 → 备份
 *
 * 第 3 条里的「已过时间点」是给定时用的；
 * 退出补备份调用时可以传 `ignoreHour: true`，
 * 这样用户白天关机、晚上退出应用时也能补上（不用等到凌晨 3 点）。
 */
export function shouldBackupNow(
  config: Pick<BackupConfig, 'enabled' | 'hour' | 'lastBackupAt'>,
  now: number,
  options?: { ignoreHour?: boolean }
): boolean {
  if (!config.enabled) return false
  if (config.lastBackupAt === null) return true

  const last = new Date(config.lastBackupAt)
  const cur = new Date(now)

  const sameDay =
    last.getFullYear() === cur.getFullYear() &&
    last.getMonth() === cur.getMonth() &&
    last.getDate() === cur.getDate()

  if (sameDay) return false
  if (options?.ignoreHour) return true
  return cur.getHours() >= config.hour
}
