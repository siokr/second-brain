/**
 * 保险库状态与顶部锁定徽标（S8.3，从 App.vue 拆出）。
 *
 * ## 为什么值得独立
 *
 * 这四样（状态 + 三个派生值 + 刷新）是**同一份状态的四个角度**，
 * 而且只有「保险库」这一个读者。放在 App.vue 里，它和分支/条目/模板
 * 那一堆混在一起，读的人要多跳 60 行才能看到「锁定徽标为什么这么显示」。
 *
 * ## 主密钥永不过桥
 *
 * 这里拿到的只有 `VaultStatus`（是否初始化、是否解锁、剩余天数、加密分支数），
 * **没有任何密钥材料**。这是 D31 的边界，不是巧合。
 */
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { VaultStatus } from '@shared/ipc'

export interface VaultUi {
  vaultStatus: Ref<VaultStatus | null>
  refreshVault: () => Promise<void>
  vaultLabel: ComputedRef<string>
  vaultLocked: ComputedRef<boolean>
  vaultLockTitle: ComputedRef<string>
}

export function useVaultStatus(): VaultUi {
  const vaultStatus = ref<VaultStatus | null>(null)

  /**
   * 刷新状态。
   *
   * 刻意不经过 App 的 `run()`：取不到状态是「读不到」不是「操作失败」，
   * 顶部徽标显示「保险库…」让用户去面板重试，比在底部压一条红字合适。
   */
  async function refreshVault(): Promise<void> {
    try {
      vaultStatus.value = await window.bridge.vaultStatus()
    } catch {
      vaultStatus.value = null
    }
  }

  /**
   * 徽标文案：四种情况分开说，因为对用户意味着完全不同的下一步 ——
   * 没密码去设置、锁着去解锁、已解锁可用、还没取到就不撒谎。
   */
  const vaultLabel = computed(() => {
    const s = vaultStatus.value
    if (!s) return '保险库…'
    if (!s.initialized) return '未设主密码'
    if (!s.unlocked) {
      return s.encryptedBranchCount > 0 ? `已锁定 · ${s.encryptedBranchCount} 个加密分支` : '已锁定'
    }
    return s.session ? `已解锁 · ${s.session.daysLeft} 天` : '已解锁'
  })

  const vaultLocked = computed(() => {
    const s = vaultStatus.value
    return Boolean(s && s.initialized && !s.unlocked)
  })

  const vaultLockTitle = computed(() => {
    const s = vaultStatus.value
    if (!s) return '正在读取保险库状态'
    if (!s.initialized) return '还没有设置主密码，点左侧保险库图标去设置'
    if (!s.unlocked) return '保险库已锁定，点左侧保险库图标解锁'
    return s.session ? `已解锁，免密登录还剩 ${s.session.daysLeft} 天` : '已解锁（未启用免密登录）'
  })

  return { vaultStatus, refreshVault, vaultLabel, vaultLocked, vaultLockTitle }
}
