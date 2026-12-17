import * as THREE from 'three'
import type { SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphAppearance, GraphTheme } from './types'
import { graphNodeColorCss } from './graphVisuals'

export interface Graph3DResourceCache {
  sphere: THREE.SphereGeometry
  degradedSphere: THREE.SphereGeometry
  shape: THREE.BoxGeometry
  ring: THREE.RingGeometry
  solid: THREE.MeshBasicMaterial
  outline: THREE.MeshBasicMaterial
  glow: THREE.MeshBasicMaterial
  ringMaterial: THREE.MeshBasicMaterial
}
export interface Graph3DResourceCount { created: number; disposed: number; active: number }
export interface Graph3DResourceCounter { geometries: Graph3DResourceCount; materials: Graph3DResourceCount; instances: Graph3DResourceCount }

function emptyCount(): Graph3DResourceCount { return { created: 0, disposed: 0, active: 0 } }
function created(count: Graph3DResourceCount): void { count.created += 1; count.active += 1 }
function disposed(count: Graph3DResourceCount): void { count.disposed += 1; count.active -= 1 }

export function createResourceCounter(): Graph3DResourceCounter { return { geometries: emptyCount(), materials: emptyCount(), instances: emptyCount() } }
export function trackGeometry<T extends THREE.BufferGeometry>(factory: () => T, counter: Graph3DResourceCounter): T { const geometry = factory(); created(counter.geometries); return geometry }
export function trackMaterial<T extends THREE.Material>(factory: () => T, counter: Graph3DResourceCounter): T { const material = factory(); created(counter.materials); return material }
export function disposeGeometry(geometry: THREE.BufferGeometry | null, counter: Graph3DResourceCounter): void { if (geometry) { geometry.dispose(); disposed(counter.geometries) } }
export function disposeMaterial(material: THREE.Material | null, counter: Graph3DResourceCounter): void { if (material) { material.dispose(); disposed(counter.materials) } }

export function createResourceCache(counter: Graph3DResourceCounter): Graph3DResourceCache {
  const cache = {
    /* 球面细分从 12×8 提到 24×16：低面数椭球的轮廓是折线，缩小的节点上看起来就是「糊」。 */
    sphere: trackGeometry(() => new THREE.SphereGeometry(1, 24, 16), counter),
    degradedSphere: trackGeometry(() => new THREE.SphereGeometry(1, 6, 4), counter),
    shape: trackGeometry(() => new THREE.BoxGeometry(1.55, 1.55, 1.55), counter),
    /* 选中环：和节点外观无关的独立圆环，始终朝向镜头（见 ForceGraph3D 的 updateObjects） */
    ring: trackGeometry(() => new THREE.RingGeometry(1, 1.16, 32), counter),
    // InstancedMesh injects instanceColor independently. Enabling vertexColors here
    // also asks the geometry for a missing per-vertex color attribute, multiplying
    // every instance by black in Chromium's WebGL renderer.
    solid: trackMaterial(() => new THREE.MeshBasicMaterial(), counter),
    outline: trackMaterial(() => new THREE.MeshBasicMaterial({ wireframe: true }), counter),
    glow: trackMaterial(() => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), counter),
    ringMaterial: trackMaterial(() => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }), counter)
  }; return cache
}

export function disposeResourceCache(cache: Graph3DResourceCache | null, counter: Graph3DResourceCounter): void {
  if (!cache) return
  disposeGeometry(cache.sphere, counter); disposeGeometry(cache.degradedSphere, counter); disposeGeometry(cache.shape, counter); disposeGeometry(cache.ring, counter)
  disposeMaterial(cache.solid, counter); disposeMaterial(cache.outline, counter); disposeMaterial(cache.glow, counter); disposeMaterial(cache.ringMaterial, counter)
}

export function createInstancedMesh(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, counter: Graph3DResourceCounter): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity); created(counter.instances); return mesh
}

export function disposeInstancedMesh(mesh: THREE.InstancedMesh | null, counter: Graph3DResourceCounter): void {
  if (!mesh) return
  mesh.dispose(); disposed(counter.instances)
}

export function createLineResources(opacity: number, counter: Graph3DResourceCounter): { geometry: THREE.BufferGeometry; material: THREE.LineBasicMaterial } {
  return { geometry: trackGeometry(() => new THREE.BufferGeometry(), counter), material: trackMaterial(() => new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity }), counter) }
}

export function disposeSceneResources(cache: Graph3DResourceCache | null, geometry: THREE.BufferGeometry | null, material: THREE.Material | null, mesh: THREE.InstancedMesh | null, glow: THREE.InstancedMesh | null, counter: Graph3DResourceCounter): void {
  disposeInstancedMesh(mesh, counter); disposeInstancedMesh(glow, counter); disposeResourceCache(cache, counter); disposeGeometry(geometry, counter); disposeMaterial(material, counter)
}

export function graphNodeColor(node: SemanticGraphNodeView, theme: GraphTheme, appearance: GraphAppearance, roleColor?: string | null): THREE.Color {
  return new THREE.Color(graphNodeColorCss(node, theme, appearance, roleColor))
}
