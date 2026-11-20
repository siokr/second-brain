<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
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
let context: CanvasRenderingContext2D | null = null
let observer: ResizeObserver | null = null
let frame = 0
let points: GraphPoint[] = []
let pointById = new Map<string, GraphPoint>()
let alpha = 0
let transform = { ...props.camera }
let action: { mode: 'node' | 'pan'; point?: GraphPoint; x: number; y: number; moved: boolean } | null = null
const radius = (): number => props.nodeSize === 'compact' ? 5 : props.nodeSize === 'large' ? 10 : 7

function rebuild(): void {
  const old = new Map(points.map((point) => [point.id, point]))
  const width = host.value?.clientWidth ?? 600, height = host.value?.clientHeight ?? 400
  points = props.nodes.map((node, index) => {
    const saved = props.positions.get(node.id), previous = old.get(node.id)
    const angle = index * 2.39996, spread = 24 * Math.sqrt(index + 1)
    return { ...node, x: saved?.x ?? previous?.x ?? width / 2 + Math.cos(angle) * spread,
      y: saved?.y ?? previous?.y ?? height / 2 + Math.sin(angle) * spread,
      vx: previous?.vx ?? 0, vy: previous?.vy ?? 0, fixed: saved?.fixed ?? previous?.fixed ?? false }
  })
  pointById = new Map(points.map((point) => [point.id, point]))
  alpha = 1
  wake()
}

function simulate(): void {
  if (alpha < 0.002) return
  const width = host.value?.clientWidth ?? 600, height = host.value?.clientHeight ?? 400
  for (let i = 0; i < points.length; i += 1) for (let j = i + 1; j < points.length; j += 1) {
    const a = points[i]!, b = points[j]!, dx = b.x - a.x || .1, dy = b.y - a.y || .1
    const d2 = Math.max(36, dx * dx + dy * dy), force = 260 * alpha / d2
    if (!a.fixed) { a.vx -= dx * force; a.vy -= dy * force }
    if (!b.fixed) { b.vx += dx * force; b.vy += dy * force }
  }
  for (const edge of props.edges) {
    const a = pointById.get(edge.source), b = pointById.get(edge.target); if (!a || !b) continue
    const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy) || 1
    const force = (distance - (edge.kind === 'parent' ? 72 : 110)) * .008 * alpha
    if (!a.fixed) { a.vx += dx / distance * force; a.vy += dy / distance * force }
    if (!b.fixed) { b.vx -= dx / distance * force; b.vy -= dy / distance * force }
  }
  for (const point of points) if (!point.fixed) {
    point.vx = (point.vx + (width / 2 - point.x) * .0008 * alpha) * .82
    point.vy = (point.vy + (height / 2 - point.y) * .0008 * alpha) * .82
    point.x += point.vx; point.y += point.vy
  }
  alpha *= .965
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
  const dpr = window.devicePixelRatio || 1, width = el.width / dpr, height = el.height / dpr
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
}
function tick(): void { frame = 0; simulate(); draw(); if (alpha >= .002 || action) frame = requestAnimationFrame(tick) }
function wake(): void { if (!frame) frame = requestAnimationFrame(tick) }
function resize(): void {
  const el = canvas.value, box = host.value; if (!el || !box) return
  const dpr = window.devicePixelRatio || 1, width = Math.max(1, box.clientWidth), height = Math.max(1, box.clientHeight)
  el.width = Math.round(width * dpr); el.height = Math.round(height * dpr); el.style.width = `${width}px`; el.style.height = `${height}px`; draw()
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
  if (point) { point.fixed = true; if (canvas.value) canvas.value.dataset.graphHit = `node:${point.id}`; emit('select', { kind: 'node', id: point.id }) }
  else { const edge = hitEdge(p.x, p.y); if (canvas.value) canvas.value.dataset.graphHit = edge ? `edge:${edge.id}` : 'none'; emit('select', edge ? { kind: 'edge', id: edge.id } : null) }
  wake()
}
function pointerMove(event: PointerEvent): void {
  if (!action) return
  const dx = event.clientX - action.x, dy = event.clientY - action.y
  if (Math.abs(dx) + Math.abs(dy) > 2) action.moved = true
  if (action.mode === 'node' && action.point) { const p = graphPoint(event); action.point.x = p.x; action.point.y = p.y; action.point.vx = 0; action.point.vy = 0 }
  else { transform.x += dx; transform.y += dy }
  action.x = event.clientX; action.y = event.clientY; draw()
}
function pointerUp(event: PointerEvent): void {
  if (!action) return
  const panned = action.mode === 'pan' && action.moved
  if (action.point) {
    action.point.fixed = action.moved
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
function renderedPixels(): number {
  if (!context || !canvas.value) return 0
  const data = context.getImageData(0, 0, canvas.value.width, canvas.value.height).data; let changed = 0
  for (let i = 4; i < data.length; i += 4) if (data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]) changed += 1
  return changed
}
function nodeClientPosition(id: string): { x: number; y: number } | null {
  const point = pointById.get(id), rect = canvas.value?.getBoundingClientRect(); if (!point || !rect) return null
  return { x: rect.left + transform.x + point.x * transform.k, y: rect.top + transform.y + point.y * transform.k }
}
function edgeClientPosition(id: string): { x: number; y: number } | null {
  const edge = props.edges.find(item => item.id === id); if (!edge) return null
  const source = nodeClientPosition(edge.source), target = nodeClientPosition(edge.target); if (!source || !target) return null
  return { x: source.x + (target.x - source.x) * .35, y: source.y + (target.y - source.y) * .35 }
}
function hitClientPosition(x: number, y: number): string | null {
  const rect = canvas.value?.getBoundingClientRect(); if (!rect) return null
  const graph = { x: (x - rect.left - transform.x) / transform.k, y: (y - rect.top - transform.y) / transform.k }
  const node = hitNode(graph.x, graph.y); if (node) return `node:${node.id}`
  const edge = hitEdge(graph.x, graph.y); return edge ? `edge:${edge.id}` : null
}

onMounted(() => { context = canvas.value?.getContext('2d', { alpha: false }) ?? null; if (canvas.value) Object.assign(canvas.value, { graphNodeClientPosition: nodeClientPosition, graphEdgeClientPosition: edgeClientPosition, graphHitClientPosition: hitClientPosition }); observer = new ResizeObserver(resize); if (host.value) observer.observe(host.value); window.addEventListener('pointerup', pointerUp); resize(); rebuild() })
onBeforeUnmount(() => { observer?.disconnect(); observer = null; cancelAnimationFrame(frame); frame = 0; window.removeEventListener('pointerup', pointerUp); if (canvas.value) { const target = canvas.value as HTMLCanvasElement & { graphNodeClientPosition?: unknown; graphEdgeClientPosition?: unknown }; delete target.graphNodeClientPosition; delete target.graphEdgeClientPosition } context = null; action = null; points = []; pointById.clear() })
watch(() => [props.nodes, props.positions], rebuild, { deep: false })
watch(() => [props.edges, props.selection, props.nodeSize, props.theme, props.appearance], () => { alpha = Math.max(alpha, .08); wake() }, { deep: true })
watch(() => props.appearance, draw, { flush: 'post' })
watch(() => [props.nodeSize, props.theme], draw, { flush: 'post' })
watch(() => props.camera, (camera) => { transform = { ...camera }; draw() }, { deep: true })
defineExpose({ renderedPixels, nodeClientPosition, edgeClientPosition })
</script>

<template><div ref="host" class="force-graph"><canvas ref="canvas" aria-label="2D 关系图" tabindex="0" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="pointerUp" @dblclick="doubleClick" @wheel="wheel" /></div></template>
<style scoped>.force-graph{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden;background:var(--bg);cursor:grab}.force-graph:active{cursor:grabbing}canvas{display:block;touch-action:none;outline:none}canvas:focus-visible{box-shadow:inset 0 0 0 2px var(--accent)}</style>
