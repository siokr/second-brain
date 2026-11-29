<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { forceCenter, forceLink, forceManyBody, forceSimulation, type Simulation } from 'd3-force-3d'
import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphAppearance, GraphCamera3D, GraphContrast, GraphNodeSize, GraphNodeStyle, GraphPoint3D, GraphSelection, GraphTheme } from './types'
import { graphPalette, nodeRadiusPx } from './graphVisuals'
import { createInstancedMesh, createLineResources, createResourceCache, createResourceCounter, disposeInstancedMesh, disposeSceneResources, graphNodeColor, type Graph3DResourceCache } from './graphThreeVisuals'
import { useGraphA11y } from './useGraphA11y'
import { nearestScreenPoint } from './graphHitTest'

const props = defineProps<{
  nodes:SemanticGraphNodeView[];edges:SemanticGraphEdgeView[]
  positions:Map<string,{x:number;y:number;z:number;fixed:boolean}>
  sessionPositions:Map<string,{x:number;y:number;z:number}>
  selection:GraphSelection;nodeSize:GraphNodeSize;nodeStyle:GraphNodeStyle
  contrast:GraphContrast;theme:GraphTheme;camera:GraphCamera3D;appearance:GraphAppearance
  degraded:boolean;layoutVersion:number
}>()
const emit = defineEmits<{
  (event:'select',value:GraphSelection):void;(event:'open-node',node:SemanticGraphNodeView):void
  (event:'update:camera',camera:GraphCamera3D):void
  (event:'session-position',nodeId:string,point:{x:number;y:number;z:number}):void
  (event:'unavailable',reason:string):void
}>()

const host = ref<HTMLDivElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const labels = ref<Array<{ id: string; text: string; x: number; y: number; node: SemanticGraphNodeView }>>([])
const graphA11y = useGraphA11y<GraphPoint3D>()
const nodeVersion = ref(0)
let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let mesh: THREE.InstancedMesh | null = null
let glowMesh: THREE.InstancedMesh | null = null
let lines: THREE.LineSegments | null = null
let resourceCache: Graph3DResourceCache | null = null
const resources = createResourceCounter()
let lineGeometry: THREE.BufferGeometry | null = null
let lineMaterial: THREE.LineBasicMaterial | null = null
let observer: ResizeObserver | null = null
let simulation: Simulation<GraphPoint3D, undefined> | null = null
let points: GraphPoint3D[] = []
let pointById = new Map<string, GraphPoint3D>()
let pointColors: THREE.Color[] = []
let edgePositions = new Float32Array(0)
let edgeColors = new Float32Array(0)
let frame = 0
let dirty = true
let disposed = false
let alpha = 0
let orbit = { ...props.camera }
let action: { mode:'node'|'rotate'|'pan';point?:GraphPoint3D;label:boolean;fixed?:boolean;x:number;y:number;moved:boolean;startOrbit:GraphCamera3D;startPoint?:{x:number;y:number;z:number;fx?:number|null;fy?:number|null;fz?:number|null} } | null = null
let lastLabelClick = { id:'', time:0 }
const raycaster = new THREE.Raycaster()
const pointer = new THREE.Vector2()
const dragPlane = new THREE.Plane()
const dragOffset = new THREE.Vector3()
const scratch = new THREE.Vector3()
const matrix = new THREE.Matrix4()
const scaleVector = new THREE.Vector3()
const positionVector = new THREE.Vector3()
const rotation = new THREE.Quaternion()
const shapeRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 4))
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const parentEdgeColor = new THREE.Color()
const referenceEdgeColor = new THREE.Color()
const selectionEdgeColor = new THREE.Color()

function nodeRadius(): number { return nodeRadiusPx(props.nodeSize) * .68 }
function syncResources(): void { if (host.value) host.value.dataset.resourceCounts = JSON.stringify(resources) }
function updatePaletteResources(): void {
  const palette = graphPalette(props.appearance, props.contrast)
  parentEdgeColor.set(palette.parentEdge); referenceEdgeColor.set(palette.referenceEdge); selectionEdgeColor.set(palette.selectionRing)
  resourceCache?.glow.color.set(palette.selectionRing); if (resourceCache) resourceCache.glow.opacity = props.contrast === 'high' ? .12 : .08
  if (scene) scene.background = new THREE.Color(palette.canvas)
}
function ensureMeshes(): void {
  if (!scene) return
  const geometry = props.nodeStyle === 'shape' ? resourceCache!.shape : props.degraded ? resourceCache!.degradedSphere : resourceCache!.sphere
  const material = props.nodeStyle === 'outline' ? resourceCache!.outline : resourceCache!.solid
  const capacity = Math.max(1, points.length)
  if (!mesh || mesh.instanceMatrix.count < capacity) {
    if (mesh) { scene.remove(mesh); disposeInstancedMesh(mesh, resources) }
    mesh = createInstancedMesh(geometry, material, capacity, resources); mesh.userData.kind = 'nodes'; scene.add(mesh)
  }
  mesh.geometry = geometry; mesh.material = material; mesh.count = points.length
  if (!glowMesh || glowMesh.instanceMatrix.count < capacity) {
    if (glowMesh) { scene.remove(glowMesh); disposeInstancedMesh(glowMesh, resources) }
    glowMesh = createInstancedMesh(resourceCache!.sphere, resourceCache!.glow, capacity, resources); glowMesh.raycast = () => undefined; scene.add(glowMesh)
  }
  glowMesh.count = points.length; glowMesh.visible = props.nodeStyle === 'constellation' && !props.degraded && !reducedMotion.matches
  syncResources(); if (host.value) host.value.dataset.glowActive = String(glowMesh.visible)
}
function updateCamera(): void {
  if (!camera) return
  const cp = Math.cos(orbit.pitch)
  camera.position.set(orbit.targetX + orbit.distance * Math.sin(orbit.yaw) * cp, orbit.targetY + orbit.distance * Math.sin(orbit.pitch), orbit.targetZ + orbit.distance * Math.cos(orbit.yaw) * cp)
  camera.lookAt(orbit.targetX, orbit.targetY, orbit.targetZ)
  camera.updateMatrixWorld()
}
function rebuild(): void {
  if (!scene) return
  const previous = new Map(points.map(point => [point.id, point]))
  points = props.nodes.map((node, index) => {
    const saved = props.positions.get(node.id), session = props.sessionPositions.get(node.id), old = previous.get(node.id)
    const radius = 14 * Math.cbrt(index + 1), phi = index * 2.399963, z = ((index * 37) % 19 - 9) * 3
    const x = saved?.x ?? session?.x ?? old?.x ?? Math.cos(phi) * radius, y = saved?.y ?? session?.y ?? old?.y ?? Math.sin(phi) * radius
    const point: GraphPoint3D = { ...node, x, y, z: saved?.z ?? session?.z ?? old?.z ?? z, vx: 0, vy: 0, vz: 0 }
    if (saved?.fixed || session) { point.fx = point.x; point.fy = point.y; point.fz = point.z }
    return point
  })
  pointById = new Map(points.map(point => [point.id, point]))
  pointColors = points.map(point => graphNodeColor(point, props.theme))
  graphA11y.sync(points, props.selection); nodeVersion.value += 1
  ensureMeshes()
  simulation?.stop()
  simulation = forceSimulation(points, 3).stop().alphaDecay(.08)
    .force('charge', forceManyBody<GraphPoint3D>().strength(-80).theta(.9))
    .force('link', forceLink<GraphPoint3D, { source: string; target: string }>(props.edges.map(edge => ({ source: edge.source, target: edge.target }))).id(point => point.id).distance(34).strength(.12))
    .force('center', forceCenter(0, 0).strength(.025))
  alpha = 1; simulation.alpha(1); updateObjects(); updateLabels(); renderer?.render(scene, camera!); dirty = false; wake()
}
function rebuildEdges(): void {
  if (!simulation) return
  simulation.force('link', forceLink<GraphPoint3D, { source: string; target: string }>(props.edges.map(edge => ({ source: edge.source, target: edge.target }))).id(point => point.id).distance(34).strength(.12))
  alpha = Math.max(alpha, .3); simulation.alpha(alpha); dirty = true; wake()
}
function updateObjects(): void {
  if (!mesh) return
  points.forEach((point, index) => {
    const selected = props.selection?.kind === 'node' && props.selection.id === point.id
    const size = nodeRadius() * (selected ? 1.35 : 1)
    scaleVector.set(size, size, size); rotation.identity()
    if (props.nodeStyle === 'shape') {
      if (point.kind === 'branch') { scaleVector.set(size * .95, size * .95, size * .42); rotation.copy(shapeRotation) }
      else if (point.kind === 'entry') scaleVector.set(size * 1.12, size * .72, size * .5)
    }
    positionVector.set(point.x, point.y, point.z); matrix.compose(positionVector, rotation, scaleVector)
    mesh!.setMatrixAt(index, matrix); mesh!.setColorAt(index, pointColors[index]!)
    if (glowMesh) { scaleVector.multiplyScalar(selected ? 1.26 : 1.55); matrix.compose(positionVector, rotation, scaleVector); glowMesh.setMatrixAt(index, matrix) }
  })
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  if (glowMesh) glowMesh.instanceMatrix.needsUpdate = true
  const required = props.edges.length * 6
  if (edgePositions.length < required) {
    edgePositions = new Float32Array(required); edgeColors = new Float32Array(required)
    lineGeometry?.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3)); lineGeometry?.setAttribute('color', new THREE.BufferAttribute(edgeColors, 3))
  }
  let offset = 0
  for (const edge of props.edges) {
    const a = pointById.get(edge.source), b = pointById.get(edge.target); if (!a || !b) continue
    edgePositions[offset] = a.x; edgePositions[offset + 1] = a.y; edgePositions[offset + 2] = a.z; edgePositions[offset + 3] = b.x; edgePositions[offset + 4] = b.y; edgePositions[offset + 5] = b.z
    const selected = props.selection?.kind === 'edge' && props.selection.id === edge.id
    const color = selected ? selectionEdgeColor : edge.kind === 'reference' ? referenceEdgeColor : parentEdgeColor
    edgeColors[offset] = color.r; edgeColors[offset + 1] = color.g; edgeColors[offset + 2] = color.b; edgeColors[offset + 3] = color.r; edgeColors[offset + 4] = color.g; edgeColors[offset + 5] = color.b; offset += 6
  }
  lineGeometry?.setDrawRange(0, offset / 3)
  const positionAttribute = lineGeometry?.getAttribute('position'), colorAttribute = lineGeometry?.getAttribute('color')
  if (positionAttribute) positionAttribute.needsUpdate = true; if (colorAttribute) colorAttribute.needsUpdate = true
  lineGeometry?.computeBoundingSphere()
}
function updateLabels(): void {
  if (!camera || !host.value) return
  const width = host.value.clientWidth, height = host.value.clientHeight
  labels.value = points.filter(point => props.selection?.kind === 'node' && props.selection.id === point.id || !props.degraded && (points.length <= 24 || orbit.distance < 130)).map(point => {
    scratch.set(point.x, point.y, point.z).project(camera!)
    return { id: point.id, text: point.locked && point.kind === 'entry' ? '匿名加密条目' : (point.label ?? point.kind), x: (scratch.x + 1) * width / 2, y: (1 - scratch.y) * height / 2, node: point }
  }).filter(label => label.x >= 0 && label.x <= width && label.y >= 0 && label.y <= height)
}
function renderFrame(): void {
  if (!renderer || !scene || !camera) return
  const simulationBatch = points.length > 500 ? 1 : points.length > 200 ? 2 : 8
  if (alpha >= .002 && !action?.point) { for (let step = 0; step < simulationBatch && alpha >= .002; step += 1) { simulation?.tick(); alpha = simulation?.alpha() ?? 0 }; dirty = true }
  if (dirty || action) { updateObjects(); updateLabels(); renderer.render(scene, camera); dirty = false }
}
function tick(): void { frame = 0; renderFrame(); if (alpha >= .002 || action || dirty) frame = requestAnimationFrame(tick) }
function wake(): void { if (!frame && !disposed) frame = requestAnimationFrame(tick) }
function resize(): void {
  if (!renderer || !camera || !host.value) return
  const width = Math.max(1, host.value.clientWidth), height = Math.max(1, host.value.clientHeight)
  renderer.setPixelRatio(props.degraded ? 1 : Math.min(window.devicePixelRatio || 1, 2)); renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix(); dirty = true; wake()
}
function aim(event: MouseEvent | PointerEvent | WheelEvent): void {
  const rect = canvas.value!.getBoundingClientRect(); pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1); raycaster.setFromCamera(pointer, camera!)
}
function hitNode(event: MouseEvent | PointerEvent): GraphPoint3D | undefined {
  if (!camera || !canvas.value) return undefined
  return nearestScreenPoint(points, camera, canvas.value.getBoundingClientRect(), event.clientX, event.clientY)
}
function hitEdge(event: PointerEvent): SemanticGraphEdgeView | undefined {
  if (!lines) return undefined; aim(event); raycaster.params.Line!.threshold = 2; const hit = raycaster.intersectObject(lines, false)[0]; return hit?.index === undefined ? undefined : props.edges[Math.floor(hit.index / 2)]
}
function countLabelEvent(kind:'Select'|'Open'):void { const key=`graphLabel${kind}Count` as const, root=document.documentElement; root.dataset[key]=String(Number(root.dataset[key]||0)+1) }
function emitSelection(value:GraphSelection,label=false):void { if(label)countLabelEvent('Select'); emit('select',value) }
function pointerDown(event: PointerEvent, directPoint?: SemanticGraphNodeView): void {
  const point = directPoint ? pointById.get(directPoint.id) : hitNode(event), mode = point ? 'node' : event.button === 1 || event.shiftKey ? 'pan' : 'rotate'
  action = { mode, point, label:Boolean(directPoint), fixed: point?.fx != null, x:event.clientX, y:event.clientY, moved:false, startOrbit:{...orbit}, startPoint:point ? { x:point.x,y:point.y,z:point.z,fx:point.fx,fy:point.fy,fz:point.fz } : undefined }
  try { canvas.value?.setPointerCapture(event.pointerId) } catch {}
  if (point) { if (!directPoint) emitSelection({kind:'node',id:point.id}); camera!.getWorldDirection(scratch); dragPlane.setFromNormalAndCoplanarPoint(scratch, new THREE.Vector3(point.x, point.y, point.z)); aim(event); const hit = new THREE.Vector3(); raycaster.ray.intersectPlane(dragPlane, hit); dragOffset.set(point.x, point.y, point.z).sub(hit); point.fx = point.x; point.fy = point.y; point.fz = point.z }
  else { const edge = hitEdge(event); emit('select', edge ? { kind: 'edge', id: edge.id } : null) }
  wake()
}
function pointerMove(event: PointerEvent): void {
  if (!action) { if (canvas.value) canvas.value.style.cursor = hitNode(event) ? 'grab' : 'default'; return }
  const dx = event.clientX - action.x, dy = event.clientY - action.y; if (Math.abs(dx) + Math.abs(dy) > 2) action.moved = true
  if (action.mode === 'node' && action.point) { if (canvas.value) canvas.value.style.cursor = 'grabbing'; aim(event); const hit = new THREE.Vector3(); if (raycaster.ray.intersectPlane(dragPlane, hit)) { hit.add(dragOffset); Object.assign(action.point, { x: hit.x, y: hit.y, z: hit.z, fx: hit.x, fy: hit.y, fz: hit.z, vx: 0, vy: 0, vz: 0 }) } }
  else if (action.mode === 'rotate') { orbit.yaw -= dx * .008; orbit.pitch = Math.max(-1.45, Math.min(1.45, orbit.pitch - dy * .008)); updateCamera() }
  else { const factor = orbit.distance * .0015; orbit.targetX -= dx * factor * Math.cos(orbit.yaw); orbit.targetZ += dx * factor * Math.sin(orbit.yaw); orbit.targetY += dy * factor; updateCamera() }
  action.x = event.clientX; action.y = event.clientY; dirty = true; wake()
}
function pointerUp(event: PointerEvent): void {
  if (!action) return
  if (action.label && action.point && !action.moved) { const now=performance.now(); emitSelection({kind:'node',id:action.point.id},true); if (lastLabelClick.id===action.point.id&&now-lastLabelClick.time<400) { countLabelEvent('Open'); emit('open-node',action.point); lastLabelClick={id:'',time:0} } else lastLabelClick={id:action.point.id,time:now} }
  if (action.point && action.moved) emit('session-position', action.point.id, { x: action.point.x, y: action.point.y, z: action.point.z })
  else if (action.point && !action.fixed && !props.sessionPositions.has(action.point.id)) { action.point.fx = null; action.point.fy = null; action.point.fz = null }
  if (host.value && action.point && action.moved) host.value.dataset.dragFixed = String(action.point.fx != null && action.point.fy != null && action.point.fz != null)
  const cameraChanged = action.mode !== 'node' && action.moved; action = null
  try { canvas.value?.releasePointerCapture(event.pointerId) } catch {}
  if (canvas.value) canvas.value.style.cursor = hitNode(event) ? 'grab' : 'default'
  if (cameraChanged) emit('update:camera', { ...orbit }); dirty = true; wake()
}
function pointerCancel(event: PointerEvent): void {
  if (!action) return
  if (action.point && action.startPoint) Object.assign(action.point, action.startPoint, { vx:0,vy:0,vz:0 })
  if (host.value) host.value.dataset.pointerCancelled = 'true'
  orbit = { ...action.startOrbit }; updateCamera(); action = null
  try { canvas.value?.releasePointerCapture(event.pointerId) } catch {}
  if (canvas.value) canvas.value.style.cursor = 'default'; dirty = true; updateObjects(); updateLabels(); renderer?.render(scene!,camera!); dirty = false; wake()
}
function wheel(event: WheelEvent): void { event.preventDefault(); orbit.distance = Math.max(30, Math.min(900, orbit.distance * Math.exp(event.deltaY * .001))); updateCamera(); emit('update:camera', { ...orbit }); dirty = true; wake() }
function doubleClick(event: MouseEvent): void { const point = hitNode(event); if (point) emit('open-node', point) }
function keydown(event: KeyboardEvent): void { graphA11y.keydown(event, points, id => emit('select', { kind: 'node', id }), point => emit('open-node', point)) }
function contextLost(event: Event): void { event.preventDefault(); emit('unavailable', 'WebGL 上下文已丢失，已降级到 2D') }
function reducedMotionChanged(): void { ensureMeshes(); dirty = true; wake() }

onMounted(() => {
  try {
    const visualPalette = graphPalette(props.appearance, props.contrast)
    scene = new THREE.Scene(); scene.background = new THREE.Color(visualPalette.canvas)
    camera = new THREE.PerspectiveCamera(50, 1, .1, 3000); updateCamera()
    renderer = new THREE.WebGLRenderer({ canvas: canvas.value!, antialias: true, alpha: false })
    resourceCache = createResourceCache(resources); syncResources()
    updatePaletteResources()
    const lineResources = createLineResources(props.contrast === 'high' ? .9 : .62, resources); lineGeometry = lineResources.geometry; lineMaterial = lineResources.material; syncResources(); lines = new THREE.LineSegments(lineGeometry, lineMaterial); scene.add(lines)
    canvas.value!.addEventListener('webglcontextlost', contextLost, false)
    reducedMotion.addEventListener('change', reducedMotionChanged)
    observer = new ResizeObserver(resize); observer.observe(host.value!); window.addEventListener('pointermove', pointerMove); window.addEventListener('pointerup', pointerUp); window.addEventListener('pointercancel', pointerCancel); resize(); rebuild()
  } catch (error) { emit('unavailable', `3D 初始化失败：${error instanceof Error ? error.message : '未知错误'}`) }
})
onBeforeUnmount(() => {
  disposed = true; cancelAnimationFrame(frame); frame = 0; simulation?.stop(); simulation = null; observer?.disconnect(); observer = null
  window.removeEventListener('pointermove', pointerMove); window.removeEventListener('pointerup', pointerUp); window.removeEventListener('pointercancel', pointerCancel); canvas.value?.removeEventListener('webglcontextlost', contextLost); reducedMotion.removeEventListener('change', reducedMotionChanged)
  disposeSceneResources(resourceCache, lineGeometry, lineMaterial, mesh, glowMesh, resources); mesh = null; glowMesh = null; renderer?.dispose(); renderer?.forceContextLoss()
  syncResources(); if (host.value) host.value.dataset.glowActive = 'false'
  renderer = null; scene = null; camera = null; mesh = null; glowMesh = null; lines = null; points = []; pointById.clear(); labels.value = []; action = null
})
watch(() => [props.nodes, props.positions, props.layoutVersion], rebuild, { deep: false })
watch(() => props.edges, rebuildEdges, { deep: false })
watch(() => [props.nodeSize, props.theme], () => { pointColors = points.map(point => graphNodeColor(point, props.theme)); alpha = Math.max(alpha, .12); dirty = true; wake() }, { deep: true })
watch(() => props.nodeStyle, () => { ensureMeshes(); dirty = true; wake() })
watch(() => props.selection, () => { graphA11y.sync(points, props.selection); dirty = true; wake() }, { deep: true })
watch(() => props.camera, value => { orbit = { ...value }; updateCamera(); dirty = true; wake() }, { deep: true })
watch(() => [props.appearance, props.contrast], () => { updatePaletteResources(); if (lineMaterial) lineMaterial.opacity = props.contrast === 'high' ? .9 : .62; ensureMeshes(); dirty = true; wake() })
</script>

<template>
  <div ref="host" class="force-graph-3d" data-test="force-graph-3d">
    <div class="canvas-a11y" role="listbox" :data-node-version="nodeVersion" :aria-activedescendant="selection?.kind === 'node' ? `graph-3d-option-${selection.id}` : undefined" tabindex="0" @keydown="keydown">
      <canvas ref="canvas" aria-hidden="true" @pointerdown="pointerDown" @dblclick="doubleClick" @wheel="wheel" />
      <div class="sr-only">
        <span v-for="(point,index) in points" :id="`graph-3d-option-${point.id}`" :key="point.id" role="option" :aria-selected="selection?.kind === 'node' && selection.id === point.id" :aria-posinset="index+1" :aria-setsize="points.length">{{ point.locked&&point.kind==='entry'?'匿名加密条目':(point.label??point.kind) }}</span>
      </div>
    </div>
    <button v-for="label in labels" :key="label.id" type="button" class="node-label" :class="{ selected:selection?.kind==='node'&&selection.id===label.id }" :data-graph-node-id="label.id" :style="{left:label.x+'px',top:label.y+'px'}" @pointerdown="pointerDown($event,label.node)" @click="$event.detail===0&&emit('select',{kind:'node',id:label.id})">{{ label.text }}</button>
  </div>
</template>
<style scoped src="./ForceGraph3D.css"></style>
