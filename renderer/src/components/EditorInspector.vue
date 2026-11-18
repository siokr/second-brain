<script setup lang="ts">
import NavIcon from './NavIcon.vue'

export type InspectorTab = 'properties' | 'attachments' | 'references'

defineProps<{ activeTab: InspectorTab }>()
defineEmits<{
  (event: 'select-tab', tab: InspectorTab): void
  (event: 'close'): void
  (event: 'unpin'): void
}>()

const tabs: { id: InspectorTab; label: string }[] = [
  { id: 'properties', label: '属性' },
  { id: 'attachments', label: '附件' },
  { id: 'references', label: '引用' }
]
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
          :aria-selected="activeTab === tab.id"
          :data-test="`inspector-tab-${tab.id}`"
          @click="$emit('select-tab', tab.id)"
        >{{ tab.label }}</button>
      </nav>
      <button type="button" class="close" aria-label="关闭检查器" title="关闭（Esc）" @click="$emit('close')"><NavIcon name="close" :size="12" /></button>
    </header>
    <div class="inspector-body">
      <div v-show="activeTab === 'properties'" data-test="inspector-properties">
        <button type="button" class="btn-ghost unpin" data-test="properties-unpin" @click="$emit('unpin')">取消固定</button>
        <slot name="properties" />
      </div>
      <div v-if="activeTab !== 'properties'" :data-test="`inspector-${activeTab}`"><slot name="detail" /></div>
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
.inspector-body { flex: 1; min-height: 0; overflow: auto; }
.unpin { margin: 8px 8px 0 auto; height: 26px; display: block; font-size: var(--fs-xs); }
</style>
