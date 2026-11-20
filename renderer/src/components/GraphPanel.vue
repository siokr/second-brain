<script setup lang="ts">
import { toRef } from 'vue'
import type { SemanticGraphNodeView } from '@shared/graph-semantic'
import ForceGraph2D from '../graph/ForceGraph2D.vue'
import GraphInspector from '../graph/GraphInspector.vue'
import SelectField from './SelectField.vue'
import { useGraphState } from '../graph/useGraphState'
import type { GraphSelection } from '../graph/types'

const props = defineProps<{ activeRoleId: string }>()
const emit = defineEmits<{ (event: 'open-branch', branchId: string): void; (event: 'open-entry', entryId: string, branchId: string): void }>()
const state = useGraphState(toRef(props, 'activeRoleId'))
function select(value: GraphSelection): void { state.selection.value = value }
function openNode(node: SemanticGraphNodeView): void {
  if (node.kind === 'branch') emit('open-branch', node.sourceId)
  if (node.kind === 'entry' && !node.locked) emit('open-entry', node.sourceId, node.branchId)
}
function expand(branchId: string): void { void state.setExpanded(branchId, true) }
const scopeOptions = [{ value: 'current', label: '当前角色' }, { value: 'all', label: '全部角色' }]
const hopOptions = [{ value: '0', label: '全部' }, { value: '1', label: '1 跳' }, { value: '2', label: '2 跳' }]
const sizeOptions = [{ value: 'compact', label: '小' }, { value: 'normal', label: '中' }, { value: 'large', label: '大' }]
const themeOptions = [{ value: 'role', label: '角色' }, { value: 'kind', label: '类型' }]
</script>

<template>
  <section class="graph-panel">
    <header class="toolbar">
      <div class="title"><h3>关系视图</h3><span>{{ state.nodes.value.length }} 点 · {{ state.edges.value.length }} 线</span></div>
      <label>范围<SelectField v-model="state.ui.value.scope" :options="scopeOptions" aria-label="图范围" /></label>
      <label class="search">搜索<input v-model="state.ui.value.query" type="search" placeholder="标题或分支…" /></label>
      <label>邻接<SelectField :model-value="String(state.ui.value.hops)" :options="hopOptions" aria-label="邻接跳数" @update:model-value="state.ui.value.hops = Number($event) as 0 | 1 | 2" /></label>
      <label><input v-model="state.ui.value.showParentEdges" data-test="show-parent" type="checkbox" />父子</label>
      <label><input v-model="state.ui.value.showReferenceEdges" data-test="show-reference" type="checkbox" />引用</label>
      <label>大小<SelectField v-model="state.ui.value.nodeSize" :options="sizeOptions" aria-label="节点大小" /></label>
      <label>配色<SelectField v-model="state.ui.value.theme" :options="themeOptions" aria-label="图配色" /></label>
      <button type="button" :disabled="state.loading.value" @click="state.load">{{ state.loading.value ? '加载中…' : '刷新' }}</button>
    </header>
    <p v-if="state.error.value" class="banner danger">{{ state.error.value }}</p>
    <p v-if="state.counts.value.lockedEntries" class="banner warn">已隐藏 {{ state.counts.value.lockedEntries }} 个加密条目的标题与内容；图中仅显示匿名节点。</p>
    <div class="workspace">
      <div v-if="!state.loading.value && !state.nodes.value.length" class="empty">没有符合条件的节点</div>
      <ForceGraph2D v-else :nodes="state.nodes.value" :edges="state.edges.value" :positions="state.positions.value"
        :selection="state.selection.value" :node-size="state.ui.value.nodeSize" :theme="state.ui.value.theme"
        @select="select" @open-node="openNode" @save-position="state.savePosition" />
      <GraphInspector :selection="state.selection.value" @open-branch="emit('open-branch', $event)"
        @open-entry="(entryId, branchId) => emit('open-entry', entryId, branchId)" @expand="expand" />
    </div>
  </section>
</template>

<style scoped>
.graph-panel{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--bg)}.toolbar{min-height:48px;display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--line);background:var(--panel);font-size:var(--fs-xs)}.title{margin-right:auto;display:flex;align-items:baseline;gap:8px}.title h3{margin:0;font-size:var(--fs-lg)}.title span{color:var(--muted)}label{display:flex;align-items:center;gap:4px;color:var(--muted);white-space:nowrap}.search input{width:130px}input,button{height:26px;font-size:var(--fs-xs)}.workspace{flex:1;display:flex;min-width:0;min-height:0}.empty{flex:1;display:grid;place-items:center;color:var(--muted)}.banner{margin:0;padding:7px 12px;font-size:var(--fs-sm)}.warn{background:var(--warn-bg);color:var(--warn-fg);border-bottom:1px solid var(--warn-line)}.danger{background:var(--danger-bg);color:var(--danger-fg);border-bottom:1px solid var(--danger-line)}
</style>
