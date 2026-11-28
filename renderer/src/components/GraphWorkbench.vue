<script setup lang="ts">
import { nextTick, ref } from 'vue'
import type { GraphWorkbenchTab } from '../graph/types'

const props = defineProps<{ modelValue: GraphWorkbenchTab }>()
const emit = defineEmits<{
  (event: 'update:modelValue', value: GraphWorkbenchTab): void
  (event: 'user-select', value: GraphWorkbenchTab): void
}>()
const detailTab = ref<HTMLButtonElement | null>(null)
const settingsTab = ref<HTMLButtonElement | null>(null)
const tabs: GraphWorkbenchTab[] = ['details', 'settings']
function select(tab: GraphWorkbenchTab, userInitiated = true): void {
  emit('update:modelValue', tab)
  if (userInitiated) emit('user-select', tab)
}
async function onKey(event: KeyboardEvent, current: GraphWorkbenchTab): Promise<void> {
  let target: GraphWorkbenchTab | null = null
  const index = tabs.indexOf(current)
  if (event.key === 'ArrowLeft') target = tabs[(index - 1 + tabs.length) % tabs.length] ?? null
  if (event.key === 'ArrowRight') target = tabs[(index + 1) % tabs.length] ?? null
  if (event.key === 'Home') target = 'details'
  if (event.key === 'End') target = 'settings'
  if (!target) return
  event.preventDefault()
  select(target)
  await nextTick()
  ;(target === 'details' ? detailTab.value : settingsTab.value)?.focus()
}
</script>

<template>
  <aside class="graph-workbench" data-graph-workbench aria-label="关系工作栏">
    <div class="graph-workbench-tabs" role="tablist" aria-label="关系工作栏视图">
      <button ref="detailTab" type="button" class="btn-ghost" role="tab" id="graph-tab-details" aria-controls="graph-panel-details" :aria-selected="modelValue === 'details'" :tabindex="modelValue === 'details' ? 0 : -1" @click="select('details')" @keydown="onKey($event, 'details')">节点详情</button>
      <button ref="settingsTab" type="button" class="btn-ghost" role="tab" id="graph-tab-settings" aria-controls="graph-panel-settings" :aria-selected="modelValue === 'settings'" :tabindex="modelValue === 'settings' ? 0 : -1" @click="select('settings')" @keydown="onKey($event, 'settings')">显示设置</button>
    </div>
    <div id="graph-panel-details" class="graph-workbench-panel" role="tabpanel" aria-labelledby="graph-tab-details" :hidden="modelValue !== 'details'"><slot name="details" /></div>
    <div id="graph-panel-settings" class="graph-workbench-panel" role="tabpanel" aria-labelledby="graph-tab-settings" :hidden="modelValue !== 'settings'"><slot name="settings" /></div>
  </aside>
</template>
