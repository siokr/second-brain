/**
 * AI 配置的读写（D30）。
 *
 * - 文件：<userData>/ai-config.json
 * - key：用 Electron 的 safeStorage 加密后存 base64，绝不落明文
 * - 这一层不 import electron 的其它能力，只用到 safeStorage，便于替换
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AiConfig, AiProvider, AiStatus } from '../../shared/ai'

export const DEFAULT_CONFIG: AiConfig = {
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat'
}

interface StoredConfig extends AiConfig {
  /** base64(safeStorage.encryptString(key)) */
  keyCipher?: string
  updatedAt?: number
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(cipher: Buffer): string
}

export class AiConfigStore {
  private readonly file: string
  private readonly safeStorage: SafeStorageLike
  private cache: StoredConfig | null = null

  constructor(userDataDir: string, safeStorage: SafeStorageLike) {
    this.file = join(userDataDir, 'ai-config.json')
    this.safeStorage = safeStorage
  }

  private async load(): Promise<StoredConfig> {
    if (this.cache) return this.cache
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw) as Partial<StoredConfig>
      this.cache = {
        provider: parsed.provider === 'openai' ? 'openai' : 'deepseek',
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : DEFAULT_CONFIG.baseUrl,
        model: typeof parsed.model === 'string' ? parsed.model : DEFAULT_CONFIG.model,
        ...(typeof parsed.keyCipher === 'string' ? { keyCipher: parsed.keyCipher } : {}),
        ...(typeof parsed.updatedAt === 'number' ? { updatedAt: parsed.updatedAt } : {})
      }
    } catch {
      this.cache = { ...DEFAULT_CONFIG }
    }
    return this.cache
  }

  async status(): Promise<AiStatus> {
    const config = await this.load()
    return {
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model,
      keyConfigured: Boolean(config.keyCipher),
      encryptionAvailable: this.safeStorage.isEncryptionAvailable()
    }
  }

  /** 保存配置；apiKey 留空表示沿用已有 key */
  async save(payload: Partial<AiConfig> & { apiKey?: string }): Promise<AiStatus> {
    const current = await this.load()
    let keyCipher = current.keyCipher

    if (payload.apiKey) {
      if (!this.safeStorage.isEncryptionAvailable()) {
        throw new Error('系统不支持安全存储（safeStorage 不可用），拒绝以明文保存 API key')
      }
      keyCipher = this.safeStorage.encryptString(payload.apiKey).toString('base64')
    }

    const next: StoredConfig = {
      provider: (payload.provider ?? current.provider) as AiProvider,
      baseUrl: (payload.baseUrl ?? current.baseUrl).trim() || DEFAULT_CONFIG.baseUrl,
      model: (payload.model ?? current.model).trim() || DEFAULT_CONFIG.model,
      ...(keyCipher ? { keyCipher } : {}),
      updatedAt: Date.now()
    }

    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    this.cache = next
    return this.status()
  }

  /** 只在主进程内调用；得到的 key 不许写日志、不许进 IPC 返回值 */
  async readApiKey(): Promise<string> {
    const config = await this.load()
    if (!config.keyCipher) throw new Error('还没有配置 API key，去左下角设置里填')
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error('系统不支持安全存储，无法解密已有 key')
    }
    return this.safeStorage.decryptString(Buffer.from(config.keyCipher, 'base64'))
  }
}
