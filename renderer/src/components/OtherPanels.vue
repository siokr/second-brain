<script setup lang="ts">
import type { Role } from '@shared/domain'
/** 搜索、导出与保险库侧栏；记忆栏因交互密集由 MemorySidebar 独立负责。 */
import type { NavKey } from '../lib/nav'
import SearchPanel from './SearchPanel.vue'
import ExportPanel from './ExportPanel.vue'
import VaultPanel from './VaultPanel.vue'

defineProps<{
  /** 只允许这三个值：其它导航项由 App.vue 自己渲染 */
  nav: NavKey
  activeRole: Role | null
  vaultLocked: boolean
}>()

const emit = defineEmits<{
  (event: 'open-palette'): void
  (event: 'open-entry', entryId: string, branchId: string): void
  (event: 'changed'): void
}>()
</script>

<template>
  <div class="panel-body">
    <template v-if="nav === 'search'">
      <div class="panel-head"><span class="label">搜索</span></div>
      <SearchPanel :active-role :vault-locked @open-palette="emit('open-palette')" @open-entry="(entryId: string, branchId: string) => emit('open-entry', entryId, branchId)" />
    </template>

    <template v-else-if="nav === 'export'">
      <div class="panel-head"><span class="label">导出</span></div>
      <ExportPanel @changed="emit('changed')" />
    </template>

    <template v-else-if="nav === 'vault'">
      <div class="panel-head"><span class="label">保险库</span></div>
      <VaultPanel @changed="emit('changed')" />
    </template>
  </div>
</template>

<style scoped>
.panel-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.panel-head {
  flex: 0 0 32px;
  height: 32px;
  display: flex;
  align-items: center;
  padding: 0 10px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

.label {
  font-size: var(--fs-xs);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--dim);
}
</style>
