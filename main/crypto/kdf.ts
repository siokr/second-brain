/**
 * 密钥派生（D31）：主密码 → scrypt → 主密钥。
 *
 * 三条硬约束，都是实测出来的，不是抄文档：
 *
 * 1. **必须用回调版**。同步版 `scryptSync` 在 N=2^15,p=3 下要 307 ms 且冻结界面；
 *    回调版同期事件循环还在跑。`verify-s81.ts` 里有一条断言专门守这个。
 *
 * 2. **必须显式给 maxmem**。Node 默认 maxmem 是 32 MB，而 N=2^15,r=8 正好需要
 *    128*N*r = 32 MB，不带 maxmem 会直接抛
 *    `ERR_CRYPTO_INVALID_SCRYPT_PARAMS: memory limit exceeded`。
 *    这一条是踩过的坑，不是预设。
 *
 * 3. **密码先做 NFC 归一化**。同一个词在不同输入法/系统下可能是不同的码点序列，
 *    不归一会导致「明明输对了却解不开」，而且极难排查。
 */
import { randomBytes, scrypt } from 'node:crypto'
import { VaultError } from './errors'

/**
 * 参数取自 D31。改动这里等于改变已加密数据的可解性——
 * 一旦有真实数据，这套参数就**冻结**了，只能靠「重设主密码时重新派生」迁移。
 */
export const KDF = {
  name: 'scrypt',
  /** 2^15 = 32768 */
  N: 1 << 15,
  r: 8,
  p: 3,
  keyLen: 32,
  saltBytes: 16,
  /** 128 * N * r = 32 MB，留 4 倍余量 */
  maxmem: 128 * 1024 * 1024
} as const

export function newSalt(): Buffer {
  return randomBytes(KDF.saltBytes)
}

/**
 * 派生一个 32 字节主密钥。
 *
 * 失败只有两种可能：参数非法（我们的 bug）或内存不够（机器问题）。
 * 两者都不该被说成「密码错误」——那是误导用户往错的方向排错。
 */
export function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  const normalized = password.normalize('NFC')
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      normalized,
      salt,
      KDF.keyLen,
      { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: KDF.maxmem },
      (err, key) => {
        if (err) {
          reject(new VaultError('INTERNAL', '密钥派生失败：算力参数或内存不满足要求。'))
          return
        }
        resolve(key)
      }
    )
  })
}
