/**
 * 把 `Vault` 适配成仓储要的 `EntryFieldCrypto`（S8.4）。
 *
 * ## 为什么是「懒」的
 *
 * repos 在 `openAppDatabase` 里创建，而 `Vault` 需要 `db` 才能构造——
 * 两者顺序互斥，没法先造好 Vault 再传进去。
 * 所以适配器持有一个 **getter**，每次调用时才去取当前 Vault。
 * 主进程和验收脚本共用这一份，避免各自实现走样。
 *
 * ## `open` 的三种返回
 *
 * - 明文 → 原样返回（迁移未覆盖、或本来就不加密）
 * - 密文 + 已解锁 → 解密
 * - 密文 + 锁定 / 没有 Vault → `null`（让上层显示「已加密」占位，而不是整页报错）
 *
 * **`seal` 相反：未解锁直接抛错。** 写路径上静默写明文，
 * 等于用户以为存了密文、实际存了明文，且永远发现不了。
 */
import type { FieldValue } from '../../shared/domain'
import { isSealed } from '../crypto/box'
import { VaultError } from '../crypto/errors'
import { openFieldValue, sealFieldValue } from '../crypto/fields'
import type { Vault } from '../crypto/vault'
import type { EntryFieldCrypto } from '../repos/crypto'

export function lazyEntryCrypto(getVault: () => Vault | null): EntryFieldCrypto {
  const requireVault = (): Vault => {
    const vault = getVault()
    if (!vault) {
      throw new VaultError('NO_KEY', '保险库还没准备好，暂时不能保存加密内容。')
    }
    if (!vault.unlocked) {
      throw new VaultError('NO_KEY', '保险库已锁定。请先解锁，再保存到加密分支。')
    }
    return vault
  }

  return {
    isUnlocked: () => Boolean(getVault()?.unlocked),

    seal(branchId, entryId, field, plain) {
      return requireVault().sealField(branchId, entryId, field, plain)
    },

    open(branchId, entryId, field, value) {
      // 明文：不管锁没锁都原样给（迁移期的旧数据、非加密分支）
      if (!isSealed(value)) return value
      const vault = getVault()
      if (!vault || !vault.unlocked) return null
      return vault.openField(branchId, entryId, field, value)
    },

    sealValue(branchId, entryId, key, value) {
      return sealFieldValue(requireVault(), branchId, entryId, key, value)
    },

    openValue(branchId, entryId, key, stored) {
      if (!(typeof stored === 'string' && isSealed(stored))) {
        return (stored ?? null) as FieldValue
      }
      const vault = getVault()
      if (!vault || !vault.unlocked) return undefined
      return openFieldValue(vault, branchId, entryId, key, stored)
    }
  }
}
