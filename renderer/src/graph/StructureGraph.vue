<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '@shared/graph-semantic'
import { layoutStructure, type StructureLayout } from '../../../main/graph/structure-layouts'
import type { GraphAppearance, GraphCamera, GraphContrast, GraphNodeSize, GraphNodeStyle, GraphSelection, GraphTheme } from './types'
import { graphPalette, nodeRadiusPx } from './graphVisuals'
import { useGraphA11y } from './useGraphA11y'

const props = defineProps<{ nodes: SemanticGraphNodeView[]; edges: SemanticGraphEdgeView[]; degraded: boolean; layout: StructureLayout; selection: GraphSelection; nodeSize: GraphNodeSize; nodeStyle: GraphNodeStyle; contrast: GraphContrast; theme: GraphTheme; camera: GraphCamera; appearance: GraphAppearance }>()
const emit = defineEmits<{ (event: 'select', value: GraphSelection): void; (event: 'open-node', node: SemanticGraphNodeView): void; (event: 'update:camera', camera: GraphCamera): void }>()
const host = ref<HTMLDivElement | null>(null)
const graphA11y = useGraphA11y<ReturnType<typeof layoutStructure>['nodes'][number]>()
const positioned = computed(() => layoutStructure({ nodes: props.nodes, edges: props.edges }, props.layout))
const byId = computed(() => new Map(positioned.value.nodes.map(node => [node.id, node])))
const roleColors = computed(() => new Map(props.nodes.filter(node => node.kind === 'role').map(node => [node.roleId, node.color])))
const radius = computed(() => nodeRadiusPx(props.nodeSize))
const transform = ref<GraphCamera>({ ...props.camera })
const hoveredNode = ref<string | null>(null)
const hoveredEdge = ref<string | null>(null)
const palette = computed(() => {
  const shared = graphPalette(props.appearance, props.contrast)
  return { background: shared.canvas, line: shared.parentEdge, reference: shared.referenceEdge, selection: shared.selectionRing, mix: props.appearance === 'paper' ? '#111827' : '#f8fafc' }
})
let action: { x: number; y: number; cameraX: number; cameraY: number } | null = null
let observer: ResizeObserver | null = null

function color(node: SemanticGraphNodeView): string {
  const base = props.theme === 'role' ? roleColors.value.get(node.roleId) || '#506780'
    : node.kind === 'role' ? '#506780' : node.kind === 'branch' ? '#77808c' : '#9aa1aa'
  return `color-mix(in srgb, ${base} 76%, ${palette.value.mix})`
}
function label(node: SemanticGraphNodeView): string { return node.locked && node.kind === 'entry' ? '匿名加密条目' : (node.label ?? node.kind) }
function displayLabel(node: SemanticGraphNodeView): string { const value = label(node); return value.length > 13 ? `${value.slice(0, 12)}…` : value }
function diamondPoints(r: number): string { return `0,${-r * 1.18} ${r * 1.18},0 0,${r * 1.18} ${-r * 1.18},0` }
function edgePath(edge: SemanticGraphEdgeView): string {
  const a = byId.value.get(edge.source), b = byId.value.get(edge.target)
  return a && b ? `M ${a.x} ${a.y} L ${b.x} ${b.y}` : ''
}
function visibleLabel(node: SemanticGraphNodeView): boolean {
  return !props.degraded && (positioned.value.nodes.length <= 28 || transform.value.k > 1.2) || hoveredNode.value === node.id || props.selection?.kind === 'node' && props.selection.id === node.id
}
function fit(): void {
  const element = host.value
  if (!element) return
  const box = positioned.value.bounds, width = Math.max(1, element.clientWidth), height = Math.max(1, element.clientHeight)
  const k = Math.max(.2, Math.min(4, Math.min((width - 80) / Math.max(1, box.width), (height - 80) / Math.max(1, box.height))))
  transform.value = { x: width / 2 - (box.minX + box.maxX) / 2 * k, y: height / 2 - (box.minY + box.maxY) / 2 * k, k }
  emit('update:camera', { ...transform.value })
}
function pointerDown(event: PointerEvent): void {
  if (event.button !== 0 || event.target !== event.currentTarget) return
  action = { x: event.clientX, y: event.clientY, cameraX: transform.value.x, cameraY: transform.value.y }
  ;(event.currentTarget as SVGElement).setPointerCapture(event.pointerId)
}
function pointerMove(event: PointerEvent): void { if (action) transform.value = { ...transform.value, x: action.cameraX + event.clientX - action.x, y: action.cameraY + event.clientY - action.y } }
function pointerUp(): void { if (action) emit('update:camera', { ...transform.value }); action = null }
function wheel(event: WheelEvent): void {
  const rect = host.value?.getBoundingClientRect(); if (!rect) return
  const px = event.clientX - rect.left, py = event.clientY - rect.top, beforeX = (px - transform.value.x) / transform.value.k, beforeY = (py - transform.value.y) / transform.value.k
  const k = Math.max(.2, Math.min(4, transform.value.k * Math.exp(-event.deltaY * .001)))
  transform.value = { x: px - beforeX * k, y: py - beforeY * k, k }; emit('update:camera', { ...transform.value })
}
function keydown(event: KeyboardEvent): void { graphA11y.keydown(event, positioned.value.nodes, id => emit('select', { kind: 'node', id }), node => emit('open-node', node)) }

watch(() => props.camera, value => { transform.value = { ...value } }, { deep: true })
watch(() => [props.nodes, props.edges, props.layout], async () => { graphA11y.sync(positioned.value.nodes, props.selection); await nextTick(); fit() }, { deep: false })
watch(() => props.selection, () => graphA11y.sync(positioned.value.nodes, props.selection), { deep: true })
onMounted(() => { graphA11y.sync(positioned.value.nodes, props.selection); observer = new ResizeObserver(() => fit()); if (host.value) observer.observe(host.value); fit() })
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="host" class="structure-host" :class="[appearance,nodeStyle,{degraded}]" :style="{ background: palette.background, '--selection':palette.selection, '--graph-canvas':palette.background }" data-test="structure-graph">
    <button class="fit" type="button" @click="fit">适应全部</button>
    <div class="a11y" role="listbox" aria-label="结构关系图，使用方向键浏览节点，回车打开" :aria-activedescendant="positioned.nodes[graphA11y.activeIndex.value]?.id ? `structure-option-${positioned.nodes[graphA11y.activeIndex.value]!.id}` : undefined" tabindex="0" @keydown="keydown">
      <span v-for="(node,index) in positioned.nodes" :id="`structure-option-${node.id}`" :key="node.id" class="sr-only" role="option" :aria-selected="selection?.kind==='node'&&selection.id===node.id" :aria-posinset="index+1" :aria-setsize="positioned.nodes.length">{{ label(node) }}</span>
    </div>
    <svg aria-hidden="true" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="pointerUp" @wheel.prevent="wheel">
      <g :transform="`translate(${transform.x} ${transform.y}) scale(${transform.k})`">
        <path v-for="edge in positioned.edges" :key="edge.id" class="edge" :class="[edge.kind,{selected:selection?.kind==='edge'&&selection.id===edge.id,hovered:hoveredEdge===edge.id}]" :style="{ stroke: edge.kind==='reference'?palette.reference:palette.line, opacity:contrast==='high'?0.95:0.7 }" :d="edgePath(edge)" @pointerenter="hoveredEdge=edge.id" @pointerleave="hoveredEdge=null" @pointerdown.stop @click.stop="emit('select',{kind:'edge',id:edge.id})" />
        <g v-for="node in positioned.nodes" :key="node.id" class="node" :data-graph-node-id="node.id" :class="{selected:selection?.kind==='node'&&selection.id===node.id,hovered:hoveredNode===node.id}" :transform="`translate(${node.x} ${node.y})`" @pointerenter="hoveredNode=node.id" @pointerleave="hoveredNode=null" @pointerdown.stop @click.stop="emit('select',{kind:'node',id:node.id})" @dblclick.stop="emit('open-node',node)">
          <circle v-if="nodeStyle!=='shape'||node.kind==='role'" class="node-mark" :r="radius" :fill="nodeStyle==='outline'?palette.background:color(node)" :stroke="color(node)" :style="{color:color(node)}" />
          <polygon v-else-if="node.kind==='branch'" class="node-mark" :points="diamondPoints(radius)" :fill="color(node)" :stroke="color(node)" :style="{color:color(node)}" />
          <rect v-else class="node-mark" :x="-radius" :y="-radius*.78" :width="radius*2" :height="radius*1.56" :fill="color(node)" :stroke="color(node)" :style="{color:color(node)}" />
          <circle v-if="selection?.kind==='node'&&selection.id===node.id" class="selection-ring" :r="radius*1.35+3" fill="none" :stroke="palette.selection" />
          <text v-if="visibleLabel(node)" x="0" :y="-radius-7" text-anchor="middle" :style="{ stroke: palette.background }">{{ displayLabel(node) }}</text>
        </g>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.structure-host{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden}.structure-host svg{display:block;width:100%;height:100%;touch-action:none;cursor:grab}.a11y{position:absolute;inset:0;outline:none;pointer-events:none}.a11y:focus-visible{box-shadow:inset 0 0 0 2px var(--accent)}.fit{position:absolute;z-index:3;top:8px;left:8px;height:26px}.edge{fill:none;stroke-width:1.2;vector-effect:non-scaling-stroke;pointer-events:stroke}.edge.reference{stroke-dasharray:5 4}.edge.selected,.edge.hovered{stroke:var(--selection)!important;stroke-width:3}.node{cursor:pointer}.node-mark{stroke-width:1;vector-effect:non-scaling-stroke}.outline .node-mark{stroke-width:2;fill:var(--graph-canvas)}.constellation:not(.degraded) .node-mark{filter:drop-shadow(0 0 3px currentColor)}.node.hovered .node-mark{stroke:var(--selection);stroke-width:3}.selection-ring{stroke-width:2;vector-effect:non-scaling-stroke}.node text{fill:var(--text);font-size:var(--fs-xs);paint-order:stroke;stroke-width:3px;stroke-linejoin:round}.sr-only{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0)}
@media(prefers-reduced-motion:reduce){.constellation .node-mark{filter:none}}
</style>
