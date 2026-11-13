/**
 * 测试用的加密适配器（S8.4）。
 *
 * ## 它是什么、不是什么
 *
 * **是**真加密：走 `box.ts` 的 AES-256-GCM + 同一套 AAD 与 `sbenc:v1:` 前缀，
 * `fields` 的 JSON 编码也走 `fields.ts` —— 和线上路径同一份实现。
 *
 * **不是**真保险库：分支密钥由 `sha256('test-key:' + branchId)` 直接推出，
 * 不跑 scrypt、不落 vault.json。所以它验证不了 KDF、密钥链、恢复码——
 * 那三件事由 S8.1 / S8.2 / S8.3 各自的验收管。
 *
 * ## 为什么要它
 *
 * S1 / S5 / S8.0 这些切片要往加密分支里写条目，但它们测的是数据层、镜像、备份，
 * 不是密码学。给每条测试都 init + unlock 一个真 Vault 会：
 * - 每条多花 ~600ms（scrypt N=2^15 两次）
 * - 复制一遍 vault.json / 解锁样板，迟早各写各的
 *
 * 用这个替身，AES 部分仍然真的在跑，scrypt 省掉。
 */
import { createHash } from 'node:crypto'
import type { FieldValue } from '../../shared/domain'
import { fieldAad, isSealed, openText, sealText } from '../../main/crypto/box'
import { openFieldValue, sealFieldValue } from '../../main/crypto/fields'
import type { EntryFieldCrypto } from '../../main/repos/crypto'

/** 由分支 id 稳定推出 32 字节密钥：同一分支每次拿到同一把 */
function keyFor(branchId: string): Buffer {
  return createHash('sha256').update(`test-key:${branchId}`).digest()
}

export interface TestEntryCrypto extends EntryFieldCrypto {
  /** 模拟「锁上保险库」：之后读密文一律返回 null，写密文抛错 */
  setLocked(locked: boolean): void
}

export function createTestEntryCrypto(options?: { locked?: boolean }): TestEntryCrypto {
  let locked = options?.locked ?? false

  /** 和 Vault 的 sealField/openField 同签名，直接喂给 fields.ts */
  const sealer = {
    sealField(branchId: string, entryId: string, field: string, plain: string): string {
      if (locked) throw new Error('保险库已锁定（测试替身）')
      return sealText(keyFor(branchId), plain, fieldAadOf(branchId, entryId, field))
    },
    openField(branchId: string, entryId: string, field: string, value: string): string {
      return openText(keyFor(branchId), value, fieldAadOf(branchId, entryId, field))
    }
  }

  return {
    setLocked(next) {
      locked = next
    },

    isUnlocked: () => !locked,

    seal: (branchId, entryId, field, plain) => sealer.sealField(branchId, entryId, field, plain),

    open(branchId, entryId, field, value) {
      if (!isSealed(value)) return value
      if (locked) return null
      return sealer.openField(branchId, entryId, field, value)
    },

    sealValue: (branchId, entryId, key, value) => sealFieldValue(sealer, branchId, entryId, key, value),

    openValue(branchId, entryId, key, stored): FieldValue | undefined {
      if (!(typeof stored === 'string' && isSealed(stored))) {
        return (stored ?? null) as FieldValue
      }
      if (locked) return undefined
      return openFieldValue(sealer, branchId, entryId, key, stored)
    }
  }
}

/** 与 `Vault.sealField` 里用的 AAD 保持一致（branchId + entryId + 字段名） */
function fieldAadOf(branchId: string, entryId: string, field: string): Buffer {
  // 直接复用 box.ts 的编码，避免测试替身自造一套 AAD（那会测不到真实的挪位保护）
  return fieldAad([branchId, entryId, field])
}

