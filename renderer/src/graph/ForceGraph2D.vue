<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { forceCenter, forceLink, forceManyBody, forceSimulation, type Simulation } from 'd3-force-3d'
import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphAppearance, GraphCamera, GraphNodeSize, GraphPoint, GraphSelection, GraphTheme } from './types'

const props = defineProps<{
  nodes: SemanticGraphNodeView[]
  edges: SemanticGraphEdgeView[]
  positions: Map<string, { x: number; y: number; fixed: boolean }>
  selection: GraphSelection
  nodeSize: GraphNodeSize
  theme: GraphTheme
  camera: GraphCamera
  appearance: GraphAppearance
}>()
const emit = defineEmits<{
  (event: 'select', value: GraphSelection): void
  (event: 'open-node', node: SemanticGraphNodeView): void
  (event: 'update:camera', camera: GraphCamera): void
}>()

const host = ref<HTMLDivElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const labelPositions = ref<Array<{ id: string; label: string; x: number; y: number; selected: boolean; node: SemanticGraphNodeView }>>([])
const activeIndex = ref(0)
const nodeVersion = ref(0)
let context: CanvasRenderingContext2D | null = null
let observer: ResizeObserver | null = null
let frame = 0
let points: GraphPoint[] = []
let pointById = new Map<string, GraphPoint>()
let alpha = 0
let transform = { ...props.camera }
let action: { mode: 'node' | 'pan'; point?: GraphPoint; x: number; y: number; moved: boolean } | null = null
let simulation: Simulation<GraphPoint, undefined> | null = null
let backingDpr = 0
let lastLabels = 0
const radius = (): number => props.nodeSize === 'compact' ? 5 : props.nodeSize === 'large' ? 10 : 7

function rebuild(): void {
  const old = new Map(points.map((point) => [point.id, point]))
  const width = host.value?.clientWidth ?? 600, height = host.value?.clientHeight ?? 400
  points = props.nodes.map((node, index) => {
    const saved = props.positions.get(node.id), previous = old.get(node.id)
    const angle = index * 2.39996, spread = 24 * Math.sqrt(index + 1)
    const fixed = saved?.fixed ?? previous?.fixed ?? false
    const x = saved?.x ?? previous?.x ?? width / 2 + Math.cos(angle) * spread
    const y = saved?.y ?? previous?.y ?? height / 2 + Math.sin(angle) * spread
    return { ...node, x, y, vx: previous?.vx ?? 0, vy: previous?.vy ?? 0, fixed,
      fx: fixed ? x : null, fy: fixed ? y : null }
  })
  pointById = new Map(points.map((point) => [point.id, point]))
  activeIndex.value = Math.min(activeIndex.value, Math.max(0, points.length - 1))
  nodeVersion.value += 1
  simulation?.stop()
  simulation = forceSimulation(points, 2).stop().alphaDecay(.5)
    .force('charge', forceManyBody<GraphPoint>().strength(-180).theta(.9))
    .force('link', forceLink<GraphPoint, { source: string; target: string }>(props.edges.map(edge => ({ source: edge.source, target: edge.target }))).id(point => point.id).distance(90).strength(.08))
    .force('center', forceCenter(width / 2, height / 2).strength(.025))
  alpha = 1; simulation.alpha(1)
  wake()
}

function simulate(): void {
  if (alpha < 0.002) return
  simulation?.tick(); alpha = simulation?.alpha() ?? 0
}

function palette(node: GraphPoint): string {
  if (node.locked) return '#737782'
  if (props.theme === 'kind') return node.kind === 'role' ? '#e8b44c' : node.kind === 'branch' ? '#67a7f5' : '#65c997'
  if (node.kind === 'role' && node.color) return node.color
  const hue = [...node.roleId].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
  return `hsl(${hue} 58% 58%)`
}
function draw(): void {
  const ctx = context, el = canvas.value; if (!ctx || !el) return
  const dpr = window.devicePixelRatio || 1
  if (dpr !== backingDpr) { resize(); return }
  const width = el.width / dpr, height = el.height / dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = props.appearance === 'paper' ? '#f4f0e6' : (getComputedStyle(el).getPropertyValue('--bg') || '#111318'); ctx.fillRect(0, 0, width, height)
  ctx.save(); ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k)
  for (const edge of props.edges) {
    const a = pointById.get(edge.source), b = pointById.get(edge.target); if (!a || !b) continue
    const selected = props.selection?.kind === 'edge' && props.selection.id === edge.id
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = selected ? (props.appearance === 'paper' ? '#17191f' : '#ffffff') : edge.kind === 'parent' ? '#687080' : '#8064c8'
    ctx.globalAlpha = selected ? 1 : .62; ctx.lineWidth = (selected ? 3 : edge.kind === 'parent' ? 1 : 1 + (edge.weight ?? .5) * 2) / transform.k
    ctx.setLineDash(edge.kind === 'reference' ? [5 / transform.k, 4 / transform.k] : []); ctx.stroke()
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1
  for (const point of points) {
    const selected = props.selection?.kind === 'node' && props.selection.id === point.id
    ctx.beginPath(); ctx.arc(point.x, point.y, (radius() + (selected ? 3 : 0)) / transform.k, 0, Math.PI * 2)
    ctx.fillStyle = palette(point); ctx.fill()
    if (selected) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 / transform.k; ctx.stroke() }
    if (point.locked) { ctx.fillStyle = '#17191f'; ctx.fillRect(point.x - 2 / transform.k, point.y - 2 / transform.k, 4 / transform.k, 4 / transform.k) }
    if (selected || transform.k > 1.25 || points.length <= 24) {
      ctx.fillStyle = props.appearance === 'paper' ? '#25272c' : point.locked ? '#a8abb2' : '#e8eaf0'; ctx.font = `${11 / transform.k}px sans-serif`; ctx.textAlign = 'center'
      ctx.fillText(point.locked && point.kind === 'entry' ? '匿名加密条目' : (point.label ?? point.kind), point.x, point.y - (radius() + 7) / transform.k)
    }
  }
  ctx.restore()
  if (performance.now() - lastLabels < 100) return
  lastLabels = performance.now()
  labelPositions.value = points.filter(point => points.length <= 24 || transform.k > 1.25 || props.selection?.kind === 'node' && props.selection.id === point.id).map(point => ({
    id: point.id, label: point.locked && point.kind === 'entry' ? '匿名加密条目' : (point.label ?? point.kind),
    x: transform.x + point.x * transform.k, y: transform.y + point.y * transform.k, selected: props.selection?.kind === 'node' && props.selection.id === point.id, node: point
  }))
}
function tick(): void { frame = 0; simulate(); draw(); if (alpha >= .002 || action) frame = requestAnimationFrame(tick) }
function wake(): void { if (!frame) frame = requestAnimationFrame(tick) }
function resize(): void {
  const el = canvas.value, box = host.value; if (!el || !box) return
  const dpr = window.devicePixelRatio || 1, width = Math.max(1, box.clientWidth), height = Math.max(1, box.clientHeight)
  backingDpr = dpr; el.width = Math.round(width * dpr); el.height = Math.round(height * dpr); el.style.width = `${width}px`; el.style.height = `${height}px`; draw()
}
function graphPoint(event: MouseEvent | PointerEvent | WheelEvent): { x: number; y: number } {
  const rect = canvas.value!.getBoundingClientRect()
  return { x: (event.clientX - rect.left - transform.x) / transform.k, y: (event.clientY - rect.top - transform.y) / transform.k }
}
function hitNode(x: number, y: number): GraphPoint | undefined {
  const tolerance = radius() / transform.k + 5 / transform.k
  return [...points].reverse().find((point) => Math.hypot(point.x - x, point.y - y) <= tolerance)
}
function hitEdge(x: number, y: number): SemanticGraphEdgeView | undefined {
  let best: { edge: SemanticGraphEdgeView; distance: number } | undefined
  for (const edge of props.edges) {
    const a = pointById.get(edge.source), b = pointById.get(edge.target); if (!a || !b) continue
    const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (length2 || 1)))
    const distance = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy))
    if (distance < 7 / transform.k && (!best || distance < best.distance)) best = { edge, distance }
  }
  return best?.edge
}
function pointerDown(event: PointerEvent): void {
  const p = graphPoint(event), point = hitNode(p.x, p.y)
  action = { mode: point ? 'node' : 'pan', point, x: event.clientX, y: event.clientY, moved: false }
  try { canvas.value?.setPointerCapture(event.pointerId) } catch { /* synthetic/retargeted pointer */ }
  if (point) { point.fixed = true; point.fx = point.x; point.fy = point.y; emit('select', { kind: 'node', id: point.id }) }
  else { const edge = hitEdge(p.x, p.y); emit('select', edge ? { kind: 'edge', id: edge.id } : null) }
  wake()
}
function pointerMove(event: PointerEvent): void {
  if (!action) return
  const dx = event.clientX - action.x, dy = event.clientY - action.y
  if (Math.abs(dx) + Math.abs(dy) > 2) action.moved = true
  if (action.mode === 'node' && action.point) { const p = graphPoint(event); action.point.x = p.x; action.point.y = p.y; action.point.fx = p.x; action.point.fy = p.y; action.point.vx = 0; action.point.vy = 0 }
  else { transform.x += dx; transform.y += dy }
  action.x = event.clientX; action.y = event.clientY; draw()
}
function pointerUp(event: PointerEvent): void {
  if (!action) return
  const panned = action.mode === 'pan' && action.moved
  if (action.point) {
    action.point.fixed = action.moved
    if (!action.moved) { action.point.fx = null; action.point.fy = null }
  }
  action = null; try { canvas.value?.releasePointerCapture(event.pointerId) } catch { /* already released */ }
  if (panned) emit('update:camera', { ...transform })
}
function doubleClick(event: MouseEvent): void {
  const point = graphPoint(event); const node = hitNode(point.x, point.y)
  if (node) emit('open-node', node)
}
function wheel(event: WheelEvent): void {
  event.preventDefault(); const before = graphPoint(event), factor = Math.exp(-event.deltaY * .001)
  transform.k = Math.max(.25, Math.min(4, transform.k * factor))
  const rect = canvas.value!.getBoundingClientRect(); transform.x = event.clientX - rect.left - before.x * transform.k; transform.y = event.clientY - rect.top - before.y * transform.k; draw()
  emit('update:camera', { ...transform })
}
function keydown(event: KeyboardEvent): void {
  if (!points.length) return
  if (event.key === 'Home') activeIndex.value = 0
  else if (event.key === 'End') activeIndex.value = points.length - 1
  else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') activeIndex.value = (activeIndex.value + 1) % points.length
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') activeIndex.value = (activeIndex.value - 1 + points.length) % points.length
  else if (event.key === 'Enter') { emit('open-node', points[activeIndex.value]!); event.preventDefault(); return }
  else return
  const point = points[activeIndex.value]!; emit('select', { kind: 'node', id: point.id }); event.preventDefault(); lastLabels = 0; draw()
}

onMounted(() => { context = canvas.value?.getContext('2d', { alpha: false }) ?? null; observer = new ResizeObserver(resize); if (host.value) observer.observe(host.value); window.addEventListener('pointerup', pointerUp); window.addEventListener('resize', resize); resize(); rebuild() })
onBeforeUnmount(() => { observer?.disconnect(); observer = null; cancelAnimationFrame(frame); frame = 0; simulation?.stop(); simulation = null; window.removeEventListener('pointerup', pointerUp); window.removeEventListener('resize', resize); context = null; action = null; points = []; pointById.clear(); labelPositions.value = [] })
watch(() => [props.nodes, props.positions], rebuild, { deep: false })
watch(() => [props.edges, props.selection, props.nodeSize, props.theme, props.appearance], () => { alpha = Math.max(alpha, .08); wake() }, { deep: true })
watch(() => props.appearance, draw, { flush: 'post' })
watch(() => [props.nodeSize, props.theme], draw, { flush: 'post' })
watch(() => props.camera, (camera) => { transform = { ...camera }; draw() }, { deep: true })
</script>

<template><div ref="host" class="force-graph"><div class="canvas-a11y" role="listbox" aria-label="2D 关系图，使用方向键浏览节点，回车打开" :data-node-version="nodeVersion" :aria-activedescendant="points[activeIndex]?.id ? `graph-option-${points[activeIndex].id}` : undefined" tabindex="0" @keydown="keydown"><canvas ref="canvas" aria-hidden="true" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="pointerUp" @dblclick="doubleClick" @wheel="wheel" /><div class="sr-only"><span v-for="(point,index) in points" :id="`graph-option-${point.id}`" :key="point.id" role="option" :aria-selected="index === activeIndex" :aria-posinset="index + 1" :aria-setsize="points.length">{{ point.locked && point.kind === 'entry' ? '匿名加密条目' : (point.label ?? point.kind) }}</span></div></div><button v-for="item in labelPositions" :key="item.id" type="button" class="node-label" :class="{ selected:item.selected }" :data-graph-node-id="item.id" :style="{left:item.x+'px',top:item.y+'px'}" :aria-label="`${item.label}，图节点`" @click="emit('select',{kind:'node',id:item.id})" @dblclick="emit('open-node',item.node)" @keydown.enter.prevent="emit('open-node',item.node)">{{ item.label }}</button></div></template>
<style scoped>.force-graph{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden;background:var(--bg);cursor:grab}.force-graph:active{cursor:grabbing}.canvas-a11y{position:absolute;inset:0;outline:none}.canvas-a11y:focus-visible{box-shadow:inset 0 0 0 2px var(--accent)}canvas{display:block;touch-action:none;outline:none}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.node-label{position:absolute;z-index:2;transform:translate(-50%,-190%);height:auto;max-width:130px;padding:1px 3px;border:0;background:color-mix(in srgb,var(--panel) 78%,transparent);color:var(--text);font-size:var(--fs-xs);line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}.node-label.selected,.node-label:focus-visible{outline:1px solid var(--accent);background:var(--panel)}</style>
