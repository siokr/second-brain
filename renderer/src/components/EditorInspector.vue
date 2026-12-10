<script setup lang="ts">
import { nextTick } from 'vue'
import NavIcon from './NavIcon.vue'

export type InspectorTab = 'properties' | 'attachments' | 'references' | 'history'

defineProps<{ activeTab: InspectorTab }>()
const emit = defineEmits<{
  (event: 'select-tab', tab: InspectorTab): void
  (event: 'close'): void
  (event: 'unpin'): void
}>()

const tabs: { id: InspectorTab; label: string }[] = [
  { id: 'properties', label: '属性' },
  { id: 'attachments', label: '附件' },
  { id: 'references', label: '引用' },
  { id: 'history', label: '历史' }
]

function onTabKeydown(event: KeyboardEvent, current: InspectorTab): void {
  const index = tabs.findIndex(tab => tab.id === current)
  let next = index
  if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
  else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = tabs.length - 1
  else return
  event.preventDefault()
  const id = tabs[next].id
  emit('select-tab', id)
  void nextTick(() => document.querySelector<HTMLElement>(`[data-test="inspector-tab-${id}"]`)?.focus())
}
</script>

<template>
  <aside class="editor-inspector" data-test="editor-inspector" role="complementary" aria-label="编辑器检查器">
    <header class="insp-head">
      <nav role="tablist" aria-label="检查器内容">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          role="tab"
          :id="`inspector-tab-${tab.id}`"
          :tabindex="activeTab === tab.id ? 0 : -1"
          :aria-controls="`inspector-panel-${tab.id}`"
          :aria-selected="activeTab === tab.id"
          :data-test="`inspector-tab-${tab.id}`"
          @click="emit('select-tab', tab.id)"
          @keydown="onTabKeydown($event, tab.id)"
        >{{ tab.label }}</button>
      </nav>
      <button type="button" class="close" aria-label="关闭检查器" title="关闭（Esc）" @click="$emit('close')"><NavIcon name="close" :size="12" /></button>
    </header>
    <div class="inspector-body">
      <div v-show="activeTab === 'properties'" id="inspector-panel-properties" role="tabpanel" aria-labelledby="inspector-tab-properties" data-test="inspector-properties">
        <button type="button" class="btn-ghost unpin" data-test="properties-unpin" @click="$emit('unpin')">取消固定</button>
        <slot name="properties" />
      </div>
      <div v-if="activeTab !== 'properties'" :id="`inspector-panel-${activeTab}`" role="tabpanel" :aria-labelledby="`inspector-tab-${activeTab}`" :data-test="`inspector-${activeTab}`"><slot name="detail" /></div>
    </div>
  </aside>
</template>

<style scoped>
.editor-inspector { width: var(--inspector-w); height: 100%; display: flex; flex-direction: column; overflow: hidden; background: var(--bg); border-left: 1px solid var(--line); }
header { height: 36px; flex: 0 0 36px; display: flex; align-items: center; border-bottom: 1px solid var(--line); background: var(--panel-2); }
nav { min-width: 0; flex: 1; height: 100%; display: flex; }
nav button { flex: 1; min-width: 0; color: var(--dim); font-size: var(--fs-xs); border-bottom: 2px solid transparent; }
nav button[aria-selected="true"] { color: var(--text); border-bottom-color: var(--accent); }
.close { width: 30px; height: 30px; display: grid; place-items: center; color: var(--dim); }
.inspector-body { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; overflow-x: hidden; }
.unpin { margin: 8px 8px 0 auto; height: 26px; display: block; font-size: var(--fs-xs); }
</style>
