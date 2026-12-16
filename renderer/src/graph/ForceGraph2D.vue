<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { forceCenter, forceLink, forceManyBody, forceSimulation, type Simulation } from 'd3-force-3d'
import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphAppearance, GraphCamera, GraphContrast, GraphNodeSize, GraphNodeStyle, GraphPoint, GraphSelection, GraphTheme } from './types'
import { graphNodeColorCss, graphPalette, nodeHitRadiusPx, nodeRadiusPx } from './graphVisuals'

const props = defineProps<{
  nodes: SemanticGraphNodeView[]
  edges: SemanticGraphEdgeView[]
  selection: GraphSelection
  nodeSize: GraphNodeSize
  nodeStyle: GraphNodeStyle
  contrast: GraphContrast
  theme: GraphTheme
  camera: GraphCamera
  appearance: GraphAppearance
  degraded: boolean
  sessionPositions: Map<string, { x: number; y: number; z: number }>
}>()
const emit = defineEmits<{
  (event: 'select', value: GraphSelection): void
  (event: 'open-node', node: SemanticGraphNodeView): void
  (event: 'update:camera', camera: GraphCamera): void
  (event: 'session-position', nodeId: string, point: { x: number; y: number; z: number }): void
}>()

const host = ref<HTMLDivElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const labelPhase = ref<'canvas' | 'dom'>('canvas')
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
let labelIdleTimer: ReturnType<typeof setTimeout> | null = null
const radius = (): number => nodeRadiusPx(props.nodeSize)
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
type LabelIdleProbe = { schedule(callback: () => void, delay: number): ReturnType<typeof setTimeout>; clear(timer: ReturnType<typeof setTimeout>): void }
const labelIdleProbe = (): LabelIdleProbe | undefined => (window as Window & { __s18LabelIdleProbe?: LabelIdleProbe }).__s18LabelIdleProbe

function nodePath(ctx: CanvasRenderingContext2D, point: GraphPoint, r: number): void {
  ctx.beginPath()
  if (props.nodeStyle !== 'shape' || point.kind === 'role') { ctx.arc(point.x, point.y, r, 0, Math.PI * 2); return }
  if (point.kind === 'branch') { ctx.moveTo(point.x, point.y - r * 1.18); ctx.lineTo(point.x + r * 1.18, point.y); ctx.lineTo(point.x, point.y + r * 1.18); ctx.lineTo(point.x - r * 1.18, point.y); ctx.closePath(); return }
  ctx.rect(point.x - r, point.y - r * .78, r * 2, r * 1.56)
}

function rebuild(): void {
  const old = new Map(points.map((point) => [point.id, point]))
  const width = host.value?.clientWidth ?? 600, height = host.value?.clientHeight ?? 400
  points = props.nodes.map((node, index) => {
    const previous = old.get(node.id), session = props.sessionPositions.get(node.id)
    const angle = index * 2.39996, spread = 24 * Math.sqrt(index + 1)
    const fixed = Boolean(session), released = !session && previous?.fixed
    const x = session?.x ?? (released ? undefined : previous?.x) ?? width / 2 + Math.cos(angle) * spread
    const y = session?.y ?? (released ? undefined : previous?.y) ?? height / 2 + Math.sin(angle) * spread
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
  wake(); scheduleDomPhase()
}

function simulate(): void {
  if (alpha < 0.002) return
  simulation?.tick(); alpha = simulation?.alpha() ?? 0
}

function palette(node: GraphPoint): string {
  const role = props.nodes.find(item => item.kind === 'role' && item.roleId === node.roleId)
  const roleColor = role?.kind === 'role' ? role.color : null
  return graphNodeColorCss(node, props.theme, props.appearance, roleColor)
}
function drawCanvasLabels(ctx: CanvasRenderingContext2D): void {
  if (labelPhase.value !== 'canvas') return
  for (const point of points) {
    const selected = props.selection?.kind === 'node' && props.selection.id === point.id
    if (selected || !props.degraded && (transform.k > 1.25 || points.length <= 24)) {
      ctx.fillStyle = graphPalette(props.appearance, props.contrast).label; ctx.font = `${11 / transform.k}px sans-serif`; ctx.textAlign = 'center'
      ctx.fillText(point.locked && point.kind === 'entry' ? '匿名加密条目' : (point.label ?? point.kind), point.x, point.y - (radius() + 7) / transform.k)
    }
  }
}
function drawEdges(ctx: CanvasRenderingContext2D, visualPalette: ReturnType<typeof graphPalette>): void {
  for (const edge of props.edges) {
    const a = pointById.get(edge.source), b = pointById.get(edge.target); if (!a || !b) continue
    const selected = props.selection?.kind === 'edge' && props.selection.id === edge.id
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y)
    ctx.strokeStyle = selected ? visualPalette.selectionRing : edge.kind === 'parent' ? visualPalette.parentEdge : visualPalette.referenceEdge
    ctx.globalAlpha = selected ? 1 : props.contrast === 'high' ? .9 : .62; ctx.lineWidth = (selected ? 3 : edge.kind === 'parent' ? 1 : 1 + (edge.weight ?? .5) * 2) / transform.k
    ctx.setLineDash(edge.kind === 'reference' ? [5 / transform.k, 4 / transform.k] : []); ctx.stroke()
  }
  ctx.setLineDash([]); ctx.globalAlpha = 1
}
function drawNodes(ctx: CanvasRenderingContext2D, visualPalette: ReturnType<typeof graphPalette>): void {
  for (const point of points) {
    const selected = props.selection?.kind === 'node' && props.selection.id === point.id
    const baseRadius = radius() / transform.k, drawRadius = baseRadius
    nodePath(ctx, point, drawRadius)
    ctx.shadowBlur = 0; ctx.globalAlpha = 1
    if (props.nodeStyle === 'constellation') {
      if (!props.degraded && !reducedMotion.matches) { ctx.shadowColor = palette(point); ctx.shadowBlur = (props.contrast === 'high' ? 8 : 5) / transform.k }
      ctx.fillStyle = palette(point); ctx.fill(); ctx.shadowBlur = 0
    } else if (props.nodeStyle === 'outline') {
      ctx.fillStyle = visualPalette.canvas; ctx.fill(); ctx.strokeStyle = palette(point); ctx.lineWidth = (props.contrast === 'high' ? 2.4 : 1.6) / transform.k; ctx.stroke()
    } else { ctx.fillStyle = palette(point); ctx.fill(); ctx.strokeStyle = visualPalette.canvas; ctx.lineWidth = 1 / transform.k; ctx.stroke() }
    if (selected) { nodePath(ctx, point, drawRadius + 3 / transform.k); ctx.strokeStyle = visualPalette.selectionRing; ctx.lineWidth = 2 / transform.k; ctx.stroke() }
    if (point.locked) { ctx.fillStyle = '#17191f'; ctx.fillRect(point.x - 2 / transform.k, point.y - 2 / transform.k, 4 / transform.k, 4 / transform.k) }
  }
}
function draw(): void {
  const ctx = context, el = canvas.value; if (!ctx || !el) return
  const dpr = window.devicePixelRatio || 1
  if (dpr !== backingDpr) { resize(); return }
  const width = el.width / dpr, height = el.height / dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height)
  const visualPalette = graphPalette(props.appearance, props.contrast)
  ctx.fillStyle = visualPalette.canvas; ctx.fillRect(0, 0, width, height)
  ctx.save(); ctx.translate(transform.x, transform.y); ctx.scale(transform.k, transform.k)
  drawEdges(ctx, visualPalette); drawNodes(ctx, visualPalette); drawCanvasLabels(ctx)
  ctx.restore()
  if (labelPhase.value !== 'dom') { labelPositions.value = []; return }
  labelPositions.value = points.filter(point => !props.degraded && (points.length <= 24 || transform.k > 1.25) || props.selection?.kind === 'node' && props.selection.id === point.id).map(point => ({
    id: point.id, label: point.locked && point.kind === 'entry' ? '匿名加密条目' : (point.label ?? point.kind),
    x: transform.x + point.x * transform.k, y: transform.y + point.y * transform.k, selected: props.selection?.kind === 'node' && props.selection.id === point.id, node: point
  }))
}
function clearLabelIdle(): void { if (labelIdleTimer !== null) { const probe = labelIdleProbe(); if (probe) probe.clear(labelIdleTimer); else clearTimeout(labelIdleTimer); labelIdleTimer = null } }
function enterCanvasPhase(): void {
  clearLabelIdle()
  if (labelPhase.value === 'canvas') { labelPositions.value = []; return }
  labelPhase.value = 'canvas'; labelPositions.value = []
}
function scheduleDomPhase(): void {
  clearLabelIdle()
  const callback = (): void => {
    labelIdleTimer = null
    if (action) return
    labelPhase.value = 'dom'; draw()
  }
  labelIdleTimer = labelIdleProbe()?.schedule(callback, 180) ?? setTimeout(callback, 180)
}
function tick(): void { frame = 0; enterCanvasPhase(); simulate(); draw(); scheduleDomPhase(); if (alpha >= .002 || action) frame = requestAnimationFrame(tick) }
function wake(): void { if (!frame) frame = requestAnimationFrame(tick) }
/**
 * 会话位置变化只同步「钉子」，不重建模拟。
 *
 * 拖动松手时父级会把当前坐标记成会话位置；以前这里跟着 `rebuild()`，
 * 而 rebuild 会把 alpha 拉回 1 重新热开整张图——用户看到的就是
 * 「松开后整体显示稍稍放大」。其实拖动过程中点已经钉在手下，
 * 会话位置只是把它记住，没必要、也不该再跑一遍力模拟。
 */
function syncSessionPins(): void {
  let released = false
  for (const point of points) {
    const session = props.sessionPositions.get(point.id)
    if (session) {
      const moved = Math.abs(point.x - session.x) > .01 || Math.abs(point.y - session.y) > .01
      point.fixed = true; point.fx = session.x; point.fy = session.y
      if (moved) { point.x = session.x; point.y = session.y }
    } else if (point.fixed) {
      /* 会话位置被清掉（重新布局 / 清空）：松开钉子，让它软软地回到力模拟 */
      point.fixed = false; point.fx = null; point.fy = null
      released = true
    }
  }
  if (released) { alpha = Math.max(alpha, .3); simulation?.alpha(alpha) }
  /* 不同步时不需要动画：没有变化时连 rAF 都不该起（否则标签阶段会白闪一次）。 */
  if (released) wake(); else draw()
}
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
  const tolerance = nodeHitRadiusPx(props.nodeSize) / transform.k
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
  enterCanvasPhase()
  const p = graphPoint(event), point = hitNode(p.x, p.y)
  action = { mode: point ? 'node' : 'pan', point, x: event.clientX, y: event.clientY, moved: false }
  try { canvas.value?.setPointerCapture(event.pointerId) } catch { /* synthetic/retargeted pointer */ }
  if (point) { point.fixed = true; point.fx = point.x; point.fy = point.y; emit('select', { kind: 'node', id: point.id }) }
  else { const edge = hitEdge(p.x, p.y); emit('select', edge ? { kind: 'edge', id: edge.id } : null) }
  wake()
}
function pointerMove(event: PointerEvent): void {
  if (!action) return
  enterCanvasPhase()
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
    else emit('session-position', action.point.id, { x: action.point.x, y: action.point.y, z: 0 })
  }
  action = null; try { canvas.value?.releasePointerCapture(event.pointerId) } catch { /* already released */ }
  if (panned) emit('update:camera', { ...transform })
  scheduleDomPhase()
}
function doubleClick(event: MouseEvent): void {
  const point = graphPoint(event); const node = hitNode(point.x, point.y)
  if (node) emit('open-node', node)
}
function wheel(event: WheelEvent): void {
  event.preventDefault(); enterCanvasPhase(); const before = graphPoint(event), factor = Math.exp(-event.deltaY * .001)
  transform.k = Math.max(.25, Math.min(4, transform.k * factor))
  const rect = canvas.value!.getBoundingClientRect(); transform.x = event.clientX - rect.left - before.x * transform.k; transform.y = event.clientY - rect.top - before.y * transform.k; draw()
  emit('update:camera', { ...transform })
  scheduleDomPhase()
}
function keydown(event: KeyboardEvent): void {
  if (!points.length) return
  if (event.key === 'Home') activeIndex.value = 0
  else if (event.key === 'End') activeIndex.value = points.length - 1
  else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') activeIndex.value = (activeIndex.value + 1) % points.length
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') activeIndex.value = (activeIndex.value - 1 + points.length) % points.length
  else if (event.key === 'Enter') { emit('open-node', points[activeIndex.value]!); event.preventDefault(); return }
  else return
  const point = points[activeIndex.value]!; emit('select', { kind: 'node', id: point.id }); event.preventDefault(); draw()
}
function reducedMotionChanged(): void { draw() }

onMounted(() => { context = canvas.value?.getContext('2d', { alpha: false }) ?? null; host.value?.addEventListener('wheel', wheel, { passive: false }); observer = new ResizeObserver(resize); if (host.value) observer.observe(host.value); reducedMotion.addEventListener('change', reducedMotionChanged); window.addEventListener('pointerup', pointerUp); window.addEventListener('resize', resize); resize(); rebuild() })
onBeforeUnmount(() => { observer?.disconnect(); observer = null; cancelAnimationFrame(frame); frame = 0; clearLabelIdle(); host.value?.removeEventListener('wheel', wheel); simulation?.stop(); simulation = null; reducedMotion.removeEventListener('change', reducedMotionChanged); window.removeEventListener('pointerup', pointerUp); window.removeEventListener('resize', resize); context = null; action = null; points = []; pointById.clear(); labelPositions.value = [] })
watch(() => props.nodes, rebuild, { deep: false })
watch(() => props.sessionPositions, syncSessionPins, { deep: false })
watch(() => props.edges, () => { alpha = Math.max(alpha, .08); wake() }, { deep: false })
watch(() => props.selection, draw, { deep: true })
watch(() => props.appearance, draw, { flush: 'post' })
watch(() => [props.nodeSize, props.nodeStyle, props.contrast, props.theme], draw, { flush: 'post' })
watch(() => props.camera, (camera) => { transform = { ...camera }; draw() }, { deep: true })
</script>

<template>
  <div ref="host" class="force-graph" :data-degraded="degraded" :data-label-phase="labelPhase" :style="{ '--graph-selection': graphPalette(appearance, contrast).selectionRing }">
    <div class="canvas-a11y" role="listbox" aria-label="2D 关系图，使用方向键浏览节点，回车打开" :data-node-version="nodeVersion" :aria-activedescendant="points[activeIndex]?.id ? `graph-option-${points[activeIndex].id}` : undefined" tabindex="0" @keydown="keydown">
      <canvas ref="canvas" aria-hidden="true" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="pointerUp" @dblclick="doubleClick" />
      <div class="sr-only"><span v-for="(point,index) in points" :id="`graph-option-${point.id}`" :key="point.id" role="option" :aria-selected="index === activeIndex" :aria-posinset="index + 1" :aria-setsize="points.length">{{ point.locked && point.kind === 'entry' ? '匿名加密条目' : (point.label ?? point.kind) }}</span></div>
    </div>
    <button v-for="item in labelPositions" :key="item.id" type="button" class="node-label" :class="{ selected:item.selected }" :data-graph-node-id="item.id" :data-graph-fixed="pointById.get(item.id)?.fixed ? 'true' : 'false'" :style="{left:item.x+'px',top:item.y+'px',color:graphPalette(appearance,contrast).label,background:graphPalette(appearance,contrast).labelBackdrop}" :aria-label="`${item.label}，图节点`" @click="emit('select',{kind:'node',id:item.id})" @dblclick="emit('open-node',item.node)" @keydown.enter.prevent="emit('open-node',item.node)">{{ item.label }}</button>
  </div>
</template>
<style scoped>.force-graph{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden;background:var(--bg);cursor:grab}.force-graph:active{cursor:grabbing}.canvas-a11y{position:absolute;inset:0;outline:none}.canvas-a11y:focus-visible{box-shadow:inset 0 0 0 2px var(--accent)}canvas{display:block;touch-action:none;outline:none}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.node-label{position:absolute;z-index:2;transform:translate(-50%,-190%);height:auto;max-width:130px;padding:1px 3px;border:0;background:color-mix(in srgb,var(--panel) 78%,transparent);color:var(--text);font-size:var(--fs-xs);line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}.node-label.selected,.node-label:focus-visible{outline:1px solid var(--graph-selection);background:var(--panel)}</style>
