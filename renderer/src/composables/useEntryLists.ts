import { ref, type Ref } from 'vue'
import type { Entry } from '@shared/domain'
import type { SideEntry } from '@shared/ipc'

export function useEntryLists(activeBranchId: Ref<string>) {
  const entries = ref<Entry[]>([])
  const sideEntries = ref<SideEntry[]>([])
  const entriesHaveLocked = ref(false)
  const sideHaveLocked = ref(false)
  let epoch = 0

  function clearLists(): void {
    epoch += 1
    entries.value = []
    sideEntries.value = []
    entriesHaveLocked.value = false
    sideHaveLocked.value = false
  }

  async function loadEntries(): Promise<void> {
    const started = epoch
    const branchId = activeBranchId.value
    const next = branchId ? await window.bridge.listEntries(branchId) : { items: [], hasLocked: false }
    if (activeBranchId.value !== branchId || started !== epoch) return
    entries.value = next.items
    entriesHaveLocked.value = next.hasLocked
  }

  async function loadSide(): Promise<void> {
    const started = epoch
    const branchId = activeBranchId.value
    const next = branchId ? await window.bridge.listSideEntries(branchId) : { items: [], hasLocked: false }
    if (activeBranchId.value !== branchId || started !== epoch) return
    sideEntries.value = next.items
    sideHaveLocked.value = next.hasLocked
  }

  return { entries, sideEntries, entriesHaveLocked, sideHaveLocked, clearLists, loadEntries, loadSide }
}
