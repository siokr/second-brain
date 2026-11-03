/**
 * 密钥链（D31）：主密码 →[scrypt]→ 主密钥 →[AES-GCM 包裹]→ 各分支密钥。
 *
 * 为什么要分成两层，而不是直接用主密钥加密正文：
 * - **改主密码不用重加密全库**：只需要用新主密钥重新包裹同一批分支密钥。
 *   一层结构下，改密码 = 解密并重加密所有条目，中途崩溃就是半个库变砖。
 * - **分支之间不共享密钥**：一个分支密钥泄露不牵连其它分支，这是 D9「分支级加密」的本义。
 *
 * 分支密钥用 `branchId` 做 AAD 包裹：把 A 分支的密钥包拷到 B 分支上，解包必然失败。
 */
import { randomBytes } from 'node:crypto'
import { openBytes, sealBytes } from './box'
import { VaultError } from './errors'

export const BRANCH_KEY_BYTES = 32

/** 新建一个分支密钥（随机，不派生——派生会让分支之间产生可推测的关联） */
export function newBranchKey(): Buffer {
  return randomBytes(BRANCH_KEY_BYTES)
}

/** 包裹分支密钥，返回可以塞进 `branch.crypto_ref` 的文本 */
export function wrapBranchKey(masterKey: Buffer, branchId: string, branchKey: Buffer): string {
  return sealBytes(masterKey, branchKey, Buffer.from(`branch-key:${branchId}`, 'utf8')).toString('base64')
}

/**
 * 解包分支密钥。
 * 这里的失败可以确定是「主密钥不对或密文被挪动」——调用方拿到的 masterKey 已经
 * 通过一次密码校验（解包一个已知的校验块），所以对外报 `BAD_PASSWORD`。
 */
export function unwrapBranchKey(masterKey: Buffer, branchId: string, wrapped: string): Buffer {
  let raw: Buffer
  try {
    raw = Buffer.from(wrapped, 'base64')
  } catch {
    throw new VaultError('BAD_FORMAT', '分支密钥的记录已损坏，无法读取。')
  }
  const key = openBytes(masterKey, raw, Buffer.from(`branch-key:${branchId}`, 'utf8'))
  if (key.length !== BRANCH_KEY_BYTES) {
    throw new VaultError('BAD_FORMAT', '分支密钥长度不对，记录可能已损坏。')
  }
  return key
}

/**
 * 主密钥校验块：解锁时先解它，用来区分「密码错」和「数据坏」。
 * 没有这个校验块，第一个字段解不开时无法告诉用户到底该改密码还是该找备份。
 */
export const CHECK_LABEL = 'second-brain:master-key-check:v1'

export function makeCheckBlock(masterKey: Buffer): string {
  return sealBytes(masterKey, Buffer.from(CHECK_LABEL, 'utf8'), Buffer.from('master-check', 'utf8')).toString('base64')
}

/** 校验主密钥是否正确；不正确时抛 `BAD_PASSWORD`（此时确实只有密码这一个变量） */
export function verifyCheckBlock(masterKey: Buffer, block: string): void {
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
