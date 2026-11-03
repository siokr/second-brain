/**
 * 字段级密封（D31）：AES-256-GCM，密文写回原列，前缀 `sbenc:v1:`。
 *
 * 落盘格式：`sbenc:v1:<base64(iv | tag | cipher)>`
 * - iv 12 字节（GCM 的标准长度），**每次加密都重新随机**，绝不复用
 * - tag 16 字节，GCM 认证标签，解密时由 OpenSSL 校验
 * - 明文不带前缀，所以「明文 / 密文」在库里可以共存，读取时看前缀分流
 *
 * 为什么 AAD 要用长度前缀而不是直接 `a + ':' + b`：
 * 字符串拼接不是单射——`('a:b', 'c')` 与 `('a', 'b:c')` 拼出来一样。
 * 分支 id 和字段名都是外部可控的字符串，拼接会让「密文挪位置」这道防线出现缺口。
 * 长度前缀编码是单射的，且比 JSON.stringify 更能一眼看出「这里在防什么」。
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { VaultError } from './errors'

export const SEALED_PREFIX = 'sbenc:v1:'

/** v1 的密码学常量；改动需要新前缀（v2），不能原地改 */
const ALGO = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32

/** 明文是否已经是密文。读库时靠它分流，不用 try/catch */
export function isSealed(value: string): boolean {
  return value.startsWith(SEALED_PREFIX)
}

/**
 * AAD 的构造（D31：`branchId + entryId + 字段名`）。
 * 三个位置都在里面，所以密文换到别的条目 / 别的字段下，认证必然失败。
 */
export function fieldAad(parts: readonly string[]): Buffer {
  const chunks: Buffer[] = []
  for (const part of parts) {
    const body = Buffer.from(part, 'utf8')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(body.length, 0)
    chunks.push(len, body)
  }
  return Buffer.concat(chunks)
}

function assertKey(key: Buffer): void {
  if (key.length !== KEY_BYTES) {
    // 这是程序内部问题，不该被说成「密码错」——否则用户会一直重输密码
    throw new VaultError('INTERNAL', `密钥长度不对：需要 ${KEY_BYTES} 字节，实际 ${key.length} 字节。`)
  }
}

/** 加密一个字符串字段，返回带前缀的密文 */
export function sealText(key: Buffer, plain: string, aad: Buffer): string {
  assertKey(key)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGO, key, iv)
  cipher.setAAD(aad)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return SEALED_PREFIX + Buffer.concat([iv, tag, body]).toString('base64')
}

/**
 * 解开一个字段。三种失败原因在 GCM 里无法区分（密码错 / 位置挪了 / 内容被改），
 * 所以文案把三种都说到，不假装能分辨（见 errors.ts 的注释）。
 */
export function openText(key: Buffer, sealed: string, aad: Buffer): string {
  assertKey(key)
  if (!isSealed(sealed)) {
    throw new VaultError('BAD_FORMAT', '这段内容不是加密后的格式，无法解密。')
  }

  const raw = Buffer.from(sealed.slice(SEALED_PREFIX.length), 'base64')
  if (raw.length < IV_BYTES + TAG_BYTES) {
    throw new VaultError('BAD_FORMAT', '密文长度不足，内容可能被截断了。')
  }

  const iv = raw.subarray(0, IV_BYTES)
  const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)
  const body = raw.subarray(IV_BYTES + TAG_BYTES)

  try {
    const decipher = createDecipheriv(ALGO, key, iv)
    decipher.setAAD(aad)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
  } catch {
    throw new VaultError(
      'DECRYPT_FAILED',
      '解不开这段内容：可能是主密码不对、这段数据被移到别的位置，或者内容被改动过。'
    )
  }
}

/**
 * 二进制版本（分支密钥包裹、附件预留用）。
 * 不分前缀，因为调用方都是自己人；前缀只用于「库里共存明文/密文」的场景。
 */
export function sealBytes(key: Buffer, plain: Buffer, aad: Buffer): Buffer {
  assertKey(key)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGO, key, iv)
  cipher.setAAD(aad)
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}

export function openBytes(key: Buffer, sealed: Buffer, aad: Buffer): Buffer {
  assertKey(key)
  if (sealed.length < IV_BYTES + TAG_BYTES) {
    throw new VaultError('BAD_FORMAT', '密文长度不足，内容可能被截断了。')
  }
  const iv = sealed.subarray(0, IV_BYTES)
  const tag = sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)
  const body = sealed.subarray(IV_BYTES + TAG_BYTES)
  try {
    const decipher = createDecipheriv(ALGO, key, iv)
    decipher.setAAD(aad)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(body), decipher.final()])
  } catch {
    throw new VaultError('DECRYPT_FAILED', '解不开这段内容：可能是密钥不对，或者内容被改动过。')
  }
}
