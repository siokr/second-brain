<script setup lang="ts">
import { computed, ref, toRef, watch } from 'vue'
import type { SemanticGraphNodeView } from '@shared/graph-semantic'
import ForceGraph2D from '../graph/ForceGraph2D.vue'
import ForceGraph3D from '../graph/ForceGraph3D.vue'
import StructureGraph from '../graph/StructureGraph.vue'
import GraphInspector from '../graph/GraphInspector.vue'
import GraphWorkbench from './GraphWorkbench.vue'
import PanelResizeHandle from './PanelResizeHandle.vue'
import SelectField from './SelectField.vue'
import { useGraphState } from '../graph/useGraphState'
import { useGraphSessionPositions } from '../graph/useGraphSessionPositions'
import type { GraphSelection, GraphWorkbenchTab } from '../graph/types'
import { PANEL_WIDTHS, usePanelWidth } from '../composables/usePanelWidth'

const props = defineProps<{ activeRoleId: string; vaultLocked?: boolean }>()
const emit = defineEmits<{ (event: 'open-branch', branchId: string): void; (event: 'open-entry', entryId: string, branchId: string): void }>()
const state = useGraphState(toRef(props, 'activeRoleId'))
/* 锁定/解锁必须立刻重取：不能继续显示上一次解锁状态的敏感数量与节点（D51）。 */
watch(() => props.vaultLocked, () => { void state.load() })
const sessionPositions = useGraphSessionPositions(state.scopeKey)
const sessionPositions2d = useGraphSessionPositions(state.scopeKey, 'force-2d')
const webglAvailable = ref((() => { const canvas = document.createElement('canvas'); const context = canvas.getContext('webgl2') || canvas.getContext('webgl'); const available = Boolean(context); context?.getExtension('WEBGL_lose_context')?.loseContext(); return available })())
const fallbackReason = ref(webglAvailable.value ? '' : 'WebGL 不可用，已降级到 2D')
const structural = computed(() => state.ui.value.mode !== 'force')
const GRAPH_DEGRADE_THRESHOLD = 1000
const degraded = computed(() => state.nodes.value.length > GRAPH_DEGRADE_THRESHOLD)
const use3d = computed(() => !structural.value && webglAvailable.value && state.ui.value.rendererPreference !== '2d')
const searchIndex = ref(-1)
const searchResults = computed(() => state.ui.value.query ? state.nodes.value.slice(0, 8) : [])
const selectedNode = computed(() => state.selection.value?.kind === 'node' ? state.nodes.value.find(node => node.id === state.selection.value?.id) ?? null : null)
const selectedBranchId = computed(() => selectedNode.value?.kind === 'branch' ? selectedNode.value.sourceId : '')
const selectedExpanded = computed(() => state.temporaryExpanded.value.has(selectedBranchId.value) || state.pinnedExpanded.value.has(selectedBranchId.value))
const selectedPinned = computed(() => state.pinnedExpanded.value.has(selectedBranchId.value))
const selectedPositionPinned = computed(() => state.selection.value?.kind === 'node' && state.positions.value.has(state.selection.value.id))
const selectedSessionPosition = computed(() => state.selection.value?.kind === 'node' && !structural.value && (use3d.value ? sessionPositions : sessionPositions2d).has(state.selection.value.id))
const settingsIntent = ref(state.ui.value.workbenchTab === 'settings')
const maintenanceBusy = ref<'relayout' | 'clear' | null>(null)
const { width: workbenchWidth, narrow: narrowWorkbench, setWidth: setWorkbenchWidth, commit: commitWorkbenchWidth, reset: resetWorkbenchWidth } = usePanelWidth(PANEL_WIDTHS.graph)
const renderedWorkbenchWidth = computed(() => narrowWorkbench.value ? PANEL_WIDTHS.graph.min : workbenchWidth.value)
function countGraphProbe(kind: 'Select' | 'Open'): void {
  const probe = (window as typeof window & { __graphInteractionProbe?: { record(kind:'Select'|'Open'):void } }).__graphInteractionProbe
  probe?.record(kind)
}
function select(value: GraphSelection): void { if (value?.kind === 'node') countGraphProbe('Select'); state.selection.value = value }
function selectWorkbenchTab(tab: GraphWorkbenchTab): void { state.ui.value.workbenchTab = tab; settingsIntent.value = tab === 'settings' }
function openSettings(): void { selectWorkbenchTab('settings') }
function openNode(node: SemanticGraphNodeView): void {
  countGraphProbe('Open')
  if (node.kind === 'branch') emit('open-branch', node.sourceId)
  if (node.kind === 'entry' && !node.locked) emit('open-entry', node.sourceId, node.branchId)
}
function unavailable(reason: string): void { fallbackReason.value = reason; webglAvailable.value = false }
function rememberPosition(nodeId: string, point: { x: number; y: number; z: number }): void { sessionPositions.remember(nodeId, point) }
function rememberPosition2d(nodeId: string, point: { x: number; y: number; z: number }): void { sessionPositions2d.remember(nodeId, point) }
async function pinPosition(nodeId: string, pinned: boolean): Promise<void> {
  const saved = state.positions.value.get(nodeId)
  const point = sessionPositions.get(nodeId) ?? (saved ? { x: saved.x, y: saved.y, z: saved.z } : null)
  if (pinned && !point) { state.error.value = '请先在 3D 图中移动该节点，再固定位置。'; return }
  await state.savePosition(nodeId, pinned ? point : null)
}
async function relayout(): Promise<void> {
  if (maintenanceBusy.value) return
  maintenanceBusy.value = 'relayout'
  try { sessionPositions.resetLayout(); sessionPositions2d.resetLayout(); await state.relayout() } finally { maintenanceBusy.value = null }
}
async function clearPositions(): Promise<void> {
  if (maintenanceBusy.value || !window.confirm('清除当前范围内全部固定位置？此操作不可撤销。')) return
  maintenanceBusy.value = 'clear'
  try { await state.clearPositions() } finally { maintenanceBusy.value = null }
}
function searchKey(event: KeyboardEvent): void {
  if (!searchResults.value.length) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); searchIndex.value = (searchIndex.value + (event.key === 'ArrowDown' ? 1 : -1) + searchResults.value.length) % searchResults.value.length }
  if (event.key === 'Enter' && searchIndex.value >= 0) { const target = searchResults.value[searchIndex.value]; if (target) { event.preventDefault(); state.selection.value = { kind: 'node', id: target.id } } }
}
watch([() => state.ui.value.query, searchResults], () => { searchIndex.value = searchResults.value.length ? Math.min(Math.max(searchIndex.value, 0), searchResults.value.length - 1) : -1 })
watch(() => state.selection.value, selection => { if (selection && !settingsIntent.value) state.ui.value.workbenchTab = 'details' })
watch([() => state.nodes.value, () => state.loadedScopeKey.value], ([nodes, scope]) => { if (scope) { const ids = nodes.map(node => node.id); sessionPositions.clearMissingNodes(scope, ids); sessionPositions2d.clearMissingNodes(scope, ids) } }, { flush: 'post' })
const scopeOptions = [{ value: 'current', label: '当前角色' }, { value: 'all', label: '全部角色' }]
const hopOptions = [{ value: '0', label: '全部' }, { value: '1', label: '1 跳' }, { value: '2', label: '2 跳' }]
const sizeOptions = [{ value: 'compact', label: '紧凑' }, { value: 'normal', label: '标准' }, { value: 'large', label: '大' }]
const nodeStyleOptions = [{ value: 'constellation', label: '星座微光' }, { value: 'outline', label: '清晰轮廓' }, { value: 'shape', label: '类型形状' }]
const contrastOptions = [{ value: 'balanced', label: '均衡' }, { value: 'high', label: '高对比' }]
const themeOptions = [{ value: 'role', label: '角色' }, { value: 'kind', label: '类型' }]
const rendererOptions = computed(() => [
  { value: 'auto', label: '自动' },
  { value: '3d', label: '3D', hint: structural.value ? '仅力导向' : undefined, disabled: structural.value },
  { value: '2d', label: '2D' }
])
const appearanceOptions = [{ value: 'dark', label: '深色' }, { value: 'paper', label: '纸张' }]
const modeOptions = [{ value: 'force', label: '力导向' }, { value: 'tree-vertical', label: '纵向树' }, { value: 'tree-horizontal', label: '横向树' }, { value: 'radial', label: '径向树' }, { value: 'mind-map', label: '思维导图' }]
watch(structural, value => {
  if (value && state.ui.value.rendererPreference === '3d') state.ui.value.rendererPreference = 'auto'
})
</script>

<template>
  <section class="graph-panel">
    <header class="toolbar" data-graph-toolbar>
      <div class="title"><h3>关系视图</h3><span>{{ state.counts.value.visibleOnly ? '可见 ' : '' }}{{ state.nodes.value.length }} 点 · {{ state.edges.value.length }} 线</span></div>
      <label class="search">搜索<span><input v-model="state.ui.value.query" type="search" placeholder="标题或分支…" @keydown="searchKey" /><ul v-if="searchResults.length"><li v-for="(node,index) in searchResults" :key="node.id"><button type="button" class="btn-ghost" :class="{ on:index===searchIndex }" @click="state.selection.value={kind:'node',id:node.id}">{{ node.locked && node.kind === 'entry' ? '匿名加密条目' : node.label }}</button></li></ul></span></label>
      <button type="button" class="btn-secondary" data-action="refresh" :disabled="state.loading.value" @click="state.load">{{ state.loading.value ? '加载中…' : '刷新' }}</button>
      <button type="button" class="btn-secondary" data-action="open-settings" @click="openSettings">显示设置</button>
    </header>
    <p v-if="state.error.value" class="banner danger">{{ state.error.value }}</p>
    <p v-if="state.counts.value.hasLocked" class="banner warn">有加密分支的内容因保险库锁定未显示（图中只含可见条目）；解锁后可显示。</p>
    <p v-if="degraded" data-test="graph-degradation" class="banner warn">节点超过 {{ GRAPH_DEGRADE_THRESHOLD }}：已减少远景标签与视觉效果。当前布局保持不变，可自行切换渲染器。</p>
    <p class="banner info">{{ structural ? '结构布局自动排版；拖动空白平移，滚轮缩放，可适应全部' : use3d ? '使用 3D 力导向探索；拖动空白旋转，Shift 拖动平移，滚轮缩放' : fallbackReason || '使用 2D Canvas 渲染' }}</p>
    <div class="workspace" :style="{ '--graph-workbench-w': renderedWorkbenchWidth + 'px' }">
      <div v-if="!state.loading.value && !state.nodes.value.length" class="empty">没有符合条件的节点</div>
      <StructureGraph v-else-if="structural" :nodes="state.nodes.value" :edges="state.edges.value" :degraded="degraded" :layout="state.ui.value.mode as Exclude<typeof state.ui.value.mode,'force'>" :selection="state.selection.value" :node-size="state.ui.value.nodeSize" :node-style="state.ui.value.nodeStyle" :contrast="state.ui.value.contrast" :theme="state.ui.value.theme" :camera="state.ui.value.camera" :appearance="state.ui.value.appearance" @select="select" @open-node="openNode" @update:camera="state.ui.value.camera=$event" />
      <ForceGraph3D v-else-if="use3d" :nodes="state.nodes.value" :edges="state.edges.value" :positions="state.positions.value" :session-positions="sessionPositions.positions.value" :layout-version="state.layoutVersion.value"
        :selection="state.selection.value" :degraded="degraded" :node-size="state.ui.value.nodeSize" :node-style="state.ui.value.nodeStyle" :contrast="state.ui.value.contrast" :theme="state.ui.value.theme" :camera="state.ui.value.camera3d" :appearance="state.ui.value.appearance"
        @select="select" @open-node="openNode" @session-position="rememberPosition" @unavailable="unavailable" @update:camera="state.ui.value.camera3d=$event" />
      <ForceGraph2D v-else :nodes="state.nodes.value" :edges="state.edges.value" :session-positions="sessionPositions2d.positions.value"
        :selection="state.selection.value" :degraded="degraded" :node-size="state.ui.value.nodeSize" :node-style="state.ui.value.nodeStyle" :contrast="state.ui.value.contrast" :theme="state.ui.value.theme" :camera="state.ui.value.camera" :appearance="state.ui.value.appearance"
        @select="select" @open-node="openNode" @session-position="rememberPosition2d" @update:camera="state.ui.value.camera=$event" />
      <PanelResizeHandle
        :model-value="workbenchWidth"
        :min="PANEL_WIDTHS.graph.min"
        :max="PANEL_WIDTHS.graph.max"
        :default-value="PANEL_WIDTHS.graph.defaultWidth"
        :direction="-1"
        :disabled="narrowWorkbench"
        label="调整关系工作栏宽度"
        data-test="graph-width-split"
        @update:model-value="setWorkbenchWidth"
        @commit="commitWorkbenchWidth"
        @reset="resetWorkbenchWidth"
      />
      <GraphWorkbench v-model="state.ui.value.workbenchTab" @user-select="selectWorkbenchTab">
        <template #details><GraphInspector :selection="state.selection.value" :nodes="state.nodes.value" :edges="state.edges.value" :expanded="selectedExpanded" :pinned="selectedPinned" :position-pinned="selectedPositionPinned" :session-position="selectedSessionPosition" :mode="structural ? 'structure' : use3d ? '3d' : '2d'" @open-branch="emit('open-branch', $event)"
          @open-entry="(entryId, branchId) => emit('open-entry', entryId, branchId)" @expand="state.setTemporary($event,true)" @collapse="state.setTemporary($event,false)" @pin="state.setPinned" @pin-position="pinPosition" /></template>
        <template #settings>
          <div class="settings-group" data-settings-group="scope"><h4>数据范围</h4><label>范围<SelectField v-model="state.ui.value.scope" :options="scopeOptions" aria-label="图范围" /></label><label>邻接<SelectField :model-value="String(state.ui.value.hops)" :options="hopOptions" aria-label="邻接跳数" @update:model-value="state.ui.value.hops = Number($event) as 0 | 1 | 2" /></label></div>
          <div class="settings-group" data-settings-group="layout"><h4>布局</h4><label>布局<SelectField v-model="state.ui.value.mode" :options="modeOptions" aria-label="图布局" /></label><label>渲染<SelectField v-model="state.ui.value.rendererPreference" :options="rendererOptions" aria-label="渲染器" /></label></div>
          <div class="settings-group" data-settings-group="nodes"><h4>节点</h4><label>外观<SelectField v-model="state.ui.value.nodeStyle" :options="nodeStyleOptions" aria-label="节点外观" /></label><label>大小<SelectField v-model="state.ui.value.nodeSize" :options="sizeOptions" aria-label="节点大小" /></label><label>配色<SelectField v-model="state.ui.value.theme" :options="themeOptions" aria-label="图配色" /></label></div>
          <div class="settings-group" data-settings-group="edges"><h4>连线</h4><label><input v-model="state.ui.value.showParentEdges" data-test="show-parent" type="checkbox" />父子</label><label><input v-model="state.ui.value.showReferenceEdges" data-test="show-reference" type="checkbox" />引用</label></div>
          <div class="settings-group" data-settings-group="canvas"><h4>画布</h4><label>底色<SelectField v-model="state.ui.value.appearance" :options="appearanceOptions" aria-label="画布底色" /></label><label>对比<SelectField v-model="state.ui.value.contrast" :options="contrastOptions" aria-label="画布对比度" /></label></div>
          <div class="settings-group maintenance-actions" data-settings-group="maintenance"><h4>维护操作</h4><button type="button" class="btn-secondary" data-action="relayout" :disabled="structural || state.loading.value || maintenanceBusy !== null" @click="relayout">{{ maintenanceBusy === 'relayout' ? '布局中…' : '重新布局' }}</button><button type="button" class="btn-danger maintenance-danger" data-action="clear-positions" :disabled="!use3d || state.loading.value || maintenanceBusy !== null" @click="clearPositions">{{ maintenanceBusy === 'clear' ? '清除中…' : '清除固定位置' }}</button></div>
        </template>
      </GraphWorkbench>
    </div>
  </section>
</template>

<style scoped>
.graph-panel{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--bg)}.toolbar{min-height:48px;display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--line);background:var(--panel);font-size:var(--fs-xs)}.title{margin-right:auto;display:flex;align-items:baseline;gap:8px;white-space:nowrap}.title h3{margin:0;font-size:var(--fs-lg)}.title span{color:var(--muted)}label{display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--muted);white-space:nowrap}.search>span{position:relative}.search input{width:clamp(120px,18vw,220px)}.search ul{position:absolute;z-index:4;top:27px;right:0;width:190px;margin:0;padding:4px;list-style:none;background:var(--panel);border:1px solid var(--line)}.search li button{width:100%;text-align:left}.search li button.on{background:var(--ctl-bg-hover)}input,button{height:26px;font-size:var(--fs-xs)}.workspace{flex:1;display:flex;min-width:0;min-height:0;overflow:hidden}.empty{flex:1;display:grid;place-items:center;color:var(--muted)}.banner{margin:0;padding:7px 12px;font-size:var(--fs-sm)}.info{color:var(--muted);border-bottom:1px solid var(--line)}.warn{background:var(--warn-bg);color:var(--warn-fg);border-bottom:1px solid var(--line)}.danger{background:var(--danger-bg);color:var(--danger-fg);border-bottom:1px solid var(--line)}.settings-group{padding:12px 0;border-bottom:1px solid var(--line)}.settings-group:first-child{padding-top:0}.settings-group h4{margin:0 0 9px;font-size:var(--fs-sm);color:var(--text)}.settings-group label+label,.settings-group button+button{margin-top:8px}.settings-group button{width:100%}
.settings-group label :deep(.select-wrap){width:132px}
.maintenance-actions{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--line);border-radius:var(--ctl-radius)}.maintenance-actions h4{margin-bottom:1px}.maintenance-actions button+button{margin-top:0}.maintenance-actions button{min-height:30px;text-align:left;padding-inline:10px}
.maintenance-danger{border:1px solid currentColor;background:transparent}
@media(max-width:960px){.toolbar{gap:6px}.title span{display:none}.search input{width:120px}}
</style>
