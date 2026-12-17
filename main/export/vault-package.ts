/**
 * `.vault` 加密包（S9）。
 *
 * 这是唯一可以安全搬到别的机器上的导出格式：整个包用**独立密码**加密，
 * 不依赖保险库的 masterKey，也不依赖当前是否解锁。
 *
 * ## 为什么用独立密码，而不是直接用主密码
 *
 * 三个理由：
 * 1. **可以给别人**：想让朋友拿走一部分记忆，不必交出主密码
 * 2. **主密码的用途不该扩散**：主密码一旦被用于第二个场景，
 *    它泄露的后果就从「本库失守」变成「所有导出包都失守」
 * 3. **导出包的生命周期与库不同**：包可能躺在网盘上几年，
 *    库的密码可能半年换一次
 *
 * ## 格式
 *
 * ```
 * sbvault:1
 * <base64(salt | iv | tag | cipher)>
 * ```
 *
 * 头部一行明文版本号，方便未来升级算法；其余全部是密文。
 * KDF 用与库相同的 scrypt 参数（N=2^15,r=8,p=3）——
 * **导出包也是用户资产，强度不该打折**。
 *
 * ## 锁定状态下的行为
 *
 * `.vault` 包**不受保险库锁定影响**——它自带密码，不依赖 masterKey。
 * 所以锁定时加密分支的内容同样能进包，而且**进包后是双重加密**：
 * 条目内容本来就是密文（masterKey 那层），整包又用包密码加密一层。
 * 解包的人需要「包密码 + 本应用 + 本库主密码」才能读到加密分支的原文。
 *
 * 这一点必须写进包里：解包者会发现自己解出的是 `sbenc:v1:…`，
 * 而不是人话。不提前说明，他们会以为包坏了。
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { isSensitiveLevel } from '../../shared/domain'
import { KDF, newSalt } from '../crypto/kdf'
import { SEALED_PREFIX } from '../crypto/box'
import { VaultError } from '../crypto/errors'
import { buildExportJson } from './json'
import type { ExportBundle } from './collect'

export const VAULT_PACKAGE_MAGIC = 'sbvault:1'

/** 包内附带的说明文档：解包者第一眼看到的东西 */
export interface VaultPackageReadme {
  exportedAt: number
  appVersion: string
  scope: string
  counts: {
    entries: number
    /**
     * 未导出（锁定 / 损坏）的条数。
     *
     * **这是 D51 明写的例外**：加密 `.vault` 包内部的摘要保留精确数量，
     * 因为包本身已被密码保护、且这是「这份包完整吗」的唯一线索。
     * 但普通导出完成提示、明文 Markdown / JSON、IPC 返回一律不许出现该数。
     */
    skipped: number
  }
  /**
   * 包里有内容是本应用的**二级密文**（加密分支的条目）。
   * 解包者需要本应用 + 原库主密码才能读那些条目。
   */
  containsDoubleEncryptedEntries: boolean
  encryptedBranchCount: number
}

/** 包内明文结构（会被整体加密） */
interface PackagePayload {
  readme: VaultPackageReadme
  /** 导出数据。已解锁的库这里是明文；锁定库的加密分支条目是二级密文 */
  data: ReturnType<typeof buildExportJson>
}

export interface PackageOptions {
  password: string
  bundle: ExportBundle
}

/**
 * 生成 `.vault` 包。返回可直接写文件的字符串。
 *
 * 密码长度由调用方（IPC 层）校验——这一层只管密码学正确性。
 */
export async function createVaultPackage(options: PackageOptions): Promise<string> {
  const { password, bundle } = options
  const salt = newSalt()
  const key = await derivePackageKey(password, salt)

  const encryptedBranches = bundle.branches.filter((b) => isSensitiveLevel(b.security))

  /* 「包里含二级密文」必须看**实际内容**，不能看分支密级。
   *
   * 为什么：解锁导出时，加密分支的条目已经被解开成明文，包里没有二级密文；
   * 只有从锁定状态导出的那部分才会残留 `sbenc:v1:…`。
   * 若按分支密级判断，会误报「需要主密码」，让解包的人白白折腾一通。
   */
  const hasSealedContent = bundle.entries.some(
    (e) =>
      e.title.startsWith(SEALED_PREFIX) ||
      e.bodyMd.startsWith(SEALED_PREFIX) ||
      Object.values(e.fields).some((v) => typeof v === 'string' && v.startsWith(SEALED_PREFIX))
  )

  const payload: PackagePayload = {
    readme: {
      exportedAt: bundle.at,
      appVersion: bundle.appVersion,
      scope: bundle.scopeLabel,
      /* 唯一允许读 bundle.skippedCount 的地方（D51 例外，见上） */
      counts: { entries: bundle.entries.length, skipped: bundle.skippedCount },
      containsDoubleEncryptedEntries: hasSealedContent,
      encryptedBranchCount: encryptedBranches.length
    },
    data: buildExportJson(bundle)
  }

  const plain = JSON.stringify(payload)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(VAULT_PACKAGE_MAGIC, 'utf8'))
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()

  key.fill(0)
  return `${VAULT_PACKAGE_MAGIC}\n${Buffer.concat([salt, iv, tag, body]).toString('base64')}\n`
}

/**
 * 解开 `.vault` 包。密码错 → `BAD_PASSWORD`。
 *
 * 这里把 GCM 的认证失败翻译成「密码错」，因为对这个包而言，
 * 密码是唯一能变的输入（文件本身没被改过的情况下）。
 * 文件损坏会先被 magic / 长度检查拦住，所以不会误报成密码错。
 */
export async function openVaultPackage(text: string, password: string): Promise<PackagePayload> {
  const lines = text.trim().split('\n')
  if (lines[0]?.trim() !== VAULT_PACKAGE_MAGIC) {
    throw new VaultError(
      'BAD_FORMAT',
      '这不是 Second Brain 的加密包（文件头不对）。请确认选对了文件。'
    )
  }

  const raw = Buffer.from((lines[1] ?? '').trim(), 'base64')
  if (raw.length < 16 + 12 + 16) {
    throw new VaultError('BAD_FORMAT', '加密包内容不完整，可能传输时被截断了。')
  }

  const salt = raw.subarray(0, 16)
  const iv = raw.subarray(16, 28)
  const tag = raw.subarray(28, 44)
  const body = raw.subarray(44)

  const key = await derivePackageKey(password, salt)
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from(VAULT_PACKAGE_MAGIC, 'utf8'))
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
    return JSON.parse(plain) as PackagePayload
  } catch {
    throw new VaultError('BAD_PASSWORD', '加密包密码不正确。')
  } finally {
    key.fill(0)
  }
}

/**
 * 包密码 → 包密钥。
 *
 * 用与库相同的 scrypt 参数：导出包同样是用户资产，强度不该打折。
 * 注意这里**没有**复用 `deriveKey`，因为它把失败映射成 INTERNAL——
 * 包场景下需要区分「密码错」和「文件坏」，语义不同。
 * 但参数来自同一个 `KDF` 常量，所以两者不会漂移。
 */
function derivePackageKey(password: string, salt: Buffer): Promise<Buffer> {
  const normalized = password.normalize('NFC')
  return new Promise((resolve, reject) => {
    scrypt(
      normalized,
      salt,
      KDF.keyLen,
      { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: KDF.maxmem },
      (err, key) => {
        if (err) {
          reject(new VaultError('INTERNAL', '导出包的密钥派生失败。'))
          return
        }
        resolve(key)
      }
    )
  })
}
