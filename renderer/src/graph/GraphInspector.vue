<script setup lang="ts">
import { computed } from 'vue'
import type { GraphSelection } from './types'
import type { SemanticGraphNodeView } from '@shared/graph-semantic'

const props = defineProps<{ selection: GraphSelection; nodes: SemanticGraphNodeView[]; edges: import('@shared/graph-semantic').SemanticGraphEdgeView[]; expanded: boolean; pinned: boolean; positionPinned?: boolean; sessionPosition?: boolean; mode: '2d' | '3d' | 'structure' }>()
const emit = defineEmits<{
  (event: 'open-branch', id: string): void
  (event: 'open-entry', entryId: string, branchId: string): void
  (event: 'expand', branchId: string): void
  (event: 'collapse', branchId: string): void
  (event: 'pin', branchId: string, pinned: boolean): void
  (event: 'pin-position', nodeId: string, pinned: boolean): void
}>()
const node = computed(() => props.selection?.kind === 'node' ? props.nodes.find(item => item.id === props.selection?.id) ?? null : null)
const edge = computed(() => props.selection?.kind === 'edge' ? props.edges.find(item => item.id === props.selection?.id) ?? null : null)
const title = computed(() => node.value?.locked && node.value.kind === 'entry' ? '匿名加密条目' : (node.value?.label ?? '未选择'))
const labelOf = (id: string): string => props.nodes.find((item) => item.id === id)?.label ?? '匿名节点'
function toggleExpanded(branchId: string): void { if (props.expanded) emit('collapse', branchId); else emit('expand', branchId) }
</script>

<template>
  <section class="graph-inspector" aria-label="关系详情">
    <template v-if="node">
      <p class="eyebrow">{{ node.kind }}</p><h4>{{ title }}</h4>
      <dl><dt>引用</dt><dd>{{ node.referenceCount }}</dd><dt>状态</dt><dd>{{ node.locked ? '已锁定' : '可读取' }}</dd></dl>
      <p v-if="node.locked && node.kind === 'entry'" class="privacy">匿名加密条目 · 解锁前不显示标题或内容</p>
      <p v-if="sessionPosition || positionPinned" class="privacy">{{ positionPinned ? '已固定位置' : '会话位置' }}</p>
      <button v-if="node.kind === 'branch'" type="button" class="btn-secondary" data-action="toggle-temporary-expansion" @click="toggleExpanded(node.sourceId)">{{ expanded ? '收起条目' : '临时展开' }}</button>
      <button v-if="node.kind === 'branch'" type="button" class="btn-secondary" data-action="toggle-pinned-expansion" @click="emit('pin', node.sourceId, !pinned)">{{ pinned ? '取消固定展开' : '固定展开' }}</button>
      <button v-if="mode === '3d'" type="button" class="btn-secondary" data-action="toggle-pinned-position" @click="emit('pin-position', node.id, !positionPinned)">{{ positionPinned ? '取消固定位置' : '固定位置' }}</button>
      <p v-else class="privacy">2D 拖动仅在当前会话生效；固定位置只适用于 3D 探索。</p>
      <button v-if="node.kind === 'branch'" type="button" class="btn-primary" data-action="open-branch" @click="emit('open-branch', node.sourceId)">打开分支</button>
      <button v-if="node.kind === 'entry'" type="button" class="btn-primary" data-action="open-entry" :disabled="node.locked" @click="emit('open-entry', node.sourceId, node.branchId)">打开条目</button>
    </template>
    <template v-else-if="edge">
      <p class="eyebrow">{{ edge.kind === 'parent' ? '父子关系' : '引用关系' }}</p><h4>已选择连线</h4>
      <dl><dt>来源</dt><dd>{{ labelOf(edge.source) }}</dd><dt>目标</dt><dd>{{ labelOf(edge.target) }}</dd><template v-if="edge.kind === 'reference'"><dt>条目</dt><dd>{{ edge.entryId }}</dd><dt>备注</dt><dd>{{ edge.note ?? '—' }}</dd><dt>权重</dt><dd>{{ edge.weight ?? '—' }}</dd></template></dl>
    </template>
    <p v-else class="empty">选择节点或连线查看详情</p>
  </section>
</template>

<style scoped>
.graph-inspector{min-width:0}.eyebrow{margin:0 0 4px;color:var(--muted);font:var(--fs-xs) var(--font-mono);text-transform:uppercase}h4{margin:0 0 16px;font-size:var(--fs-lg);overflow-wrap:anywhere}dl{display:grid;grid-template-columns:52px 1fr;gap:8px;margin:0 0 14px;font-size:var(--fs-sm)}dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere}.privacy,.empty{font-size:var(--fs-sm);line-height:1.5;color:var(--muted)}button{width:100%;margin-top:8px}
</style>
