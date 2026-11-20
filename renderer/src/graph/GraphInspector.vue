<script setup lang="ts">
import { computed } from 'vue'
import type { GraphSelection } from './types'

const props = defineProps<{ selection: GraphSelection }>()
const emit = defineEmits<{
  (event: 'open-branch', id: string): void
  (event: 'open-entry', entryId: string, branchId: string): void
  (event: 'expand', branchId: string): void
}>()
const node = computed(() => props.selection?.kind === 'node' ? props.selection.value : null)
const edge = computed(() => props.selection?.kind === 'edge' ? props.selection.value : null)
const title = computed(() => node.value?.locked && node.value.kind === 'entry' ? '匿名加密条目' : (node.value?.label ?? '未选择'))
</script>

<template>
  <aside class="inspector" aria-label="关系详情">
    <template v-if="node">
      <p class="eyebrow">{{ node.kind }}</p><h4>{{ title }}</h4>
      <dl><dt>引用</dt><dd>{{ node.referenceCount }}</dd><dt>状态</dt><dd>{{ node.locked ? '已锁定' : '可读取' }}</dd></dl>
      <p v-if="node.locked && node.kind === 'entry'" class="privacy">匿名加密条目 · 解锁前不显示标题或内容</p>
      <button v-if="node.kind === 'branch'" type="button" @click="emit('expand', node.sourceId)">展开条目</button>
      <button v-if="node.kind === 'branch'" type="button" @click="emit('open-branch', node.sourceId)">打开分支</button>
      <button v-if="node.kind === 'entry'" type="button" :disabled="node.locked" @click="emit('open-entry', node.sourceId, node.branchId)">打开条目</button>
    </template>
    <template v-else-if="edge">
      <p class="eyebrow">{{ edge.kind === 'parent' ? '父子关系' : '引用关系' }}</p><h4>已选择连线</h4>
      <dl><dt>来源</dt><dd>{{ edge.source }}</dd><dt>目标</dt><dd>{{ edge.target }}</dd><template v-if="edge.kind === 'reference'"><dt>权重</dt><dd>{{ edge.weight ?? '—' }}</dd></template></dl>
    </template>
    <p v-else class="empty">选择节点或连线查看详情</p>
  </aside>
</template>

<style scoped>
.inspector{width:var(--inspector-w);flex:0 0 var(--inspector-w);padding:14px;border-left:1px solid var(--line);background:var(--panel);overflow:auto}.eyebrow{margin:0 0 4px;color:var(--muted);font:var(--fs-xs) var(--font-mono);text-transform:uppercase}h4{margin:0 0 16px;font-size:var(--fs-lg);overflow-wrap:anywhere}dl{display:grid;grid-template-columns:52px 1fr;gap:8px;margin:0 0 14px;font-size:var(--fs-sm)}dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere}.privacy,.empty{font-size:var(--fs-sm);line-height:1.5;color:var(--muted)}button{width:100%;margin-top:8px}
</style>
