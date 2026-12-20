/**
 * AI 配置的读写（D30）。
 *
 * - 文件：<userData>/ai-config.json
 * - key：用 Electron 的 safeStorage 加密后存 base64，绝不落明文
 * - 这一层不 import electron 的其它能力，只用到 safeStorage，便于替换
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { chatEndpoint, isDeepSeekEndpoint } from './endpoint'
import { DEEPSEEK_BASE, DEEPSEEK_FLASH, type AiConfig, type AiProvider, type AiStatus } from '../../shared/ai'

export const DEFAULT_CONFIG: AiConfig = {
  provider: 'deepseek',
  baseUrl: DEEPSEEK_BASE,
  model: DEEPSEEK_FLASH
}

interface StoredConfig extends AiConfig {
  /** base64(safeStorage.encryptString(key)) */
  keyCipher?: string
  updatedAt?: number
}

function migrateModel(config: StoredConfig): StoredConfig {
  if (config.provider === 'deepseek' && config.model === 'deepseek-chat' &&
      isDeepSeekEndpoint(chatEndpoint(config.baseUrl))) return { ...config, model: DEEPSEEK_FLASH }
  return config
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
      this.cache = migrateModel({
        provider: parsed.provider === 'openai' ? 'openai' : 'deepseek',
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : DEFAULT_CONFIG.baseUrl,
        model: typeof parsed.model === 'string' ? parsed.model : DEFAULT_CONFIG.model,
        ...(typeof parsed.keyCipher === 'string' ? { keyCipher: parsed.keyCipher } : {}),
        ...(typeof parsed.updatedAt === 'number' ? { updatedAt: parsed.updatedAt } : {})
      })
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

    const next = migrateModel({
      provider: (payload.provider ?? current.provider) as AiProvider,
      baseUrl: (payload.baseUrl ?? current.baseUrl).trim() || DEFAULT_CONFIG.baseUrl,
      model: (payload.model ?? current.model).trim() || DEFAULT_CONFIG.model,
      ...(keyCipher ? { keyCipher } : {}),
      updatedAt: Date.now()
    })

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

    /*
     * 解密失败几乎只有一种原因：密文不是这台机器/这个系统账户加密的。
     * safeStorage 在 Windows 上把真正的主密钥放在 profile 的 `Local State` 里
     * （DPAPI 包着），所以换了系统账户、重装系统、或者把配置拷到别的 profile，
     * 密文就解不开了。
     *
     * 这时候**不能把 Chromium 的原文抛给用户**：
     *   Error while decrypting the ciphertext provided to safeStorage.decryptString.
     * 那句话既没说清"是我的问题还是机器的问题"，也没说下一步该干什么。
     * 而且 `status()` 仍然报 keyConfigured: true（文件里确实有密文），
     * 用户会觉得"明明配了 key 却说没配"。
     */
    try {
      return this.safeStorage.decryptString(Buffer.from(config.keyCipher, 'base64'))
    } catch {
      throw new AiKeyError(
        'API key 解不开了：它当初是在另一台机器或另一个系统账户上加密的。' +
          '去左下角设置里重新填一次 key 就行（旧密文会被覆盖）。'
      )
    }
  }
}

/**
 * API key 解不开。
 *
 * 单独一个类型，是因为「解不开」和「没配」是两回事：
 * 「没配」要去填，「解不开」要去重填——后者还多一层含义：这台机器上
 * 别人的密文他解不了，这正是我们要的（密文绑机器绑账户）。
 */
export class AiKeyError extends Error {
  readonly code = 'AI_KEY_UNREADABLE'
  constructor(message: string) {
    super(message)
    this.name = 'AiKeyError'
  }
}
