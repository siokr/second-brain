import * as THREE from 'three'
import type { SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphTheme } from './types'

export interface Graph3DResourceCache {
  sphere: THREE.SphereGeometry
  degradedSphere: THREE.SphereGeometry
  shape: THREE.BoxGeometry
  solid: THREE.MeshBasicMaterial
  outline: THREE.MeshBasicMaterial
  glow: THREE.MeshBasicMaterial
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
    sphere: trackGeometry(() => new THREE.SphereGeometry(1, 12, 8), counter),
    degradedSphere: trackGeometry(() => new THREE.SphereGeometry(1, 6, 4), counter),
    shape: trackGeometry(() => new THREE.BoxGeometry(1.55, 1.55, 1.55), counter),
    solid: trackMaterial(() => new THREE.MeshBasicMaterial({ vertexColors: true }), counter),
    outline: trackMaterial(() => new THREE.MeshBasicMaterial({ vertexColors: true, wireframe: true }), counter),
    glow: trackMaterial(() => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), counter)
  }; return cache
}

export function disposeResourceCache(cache: Graph3DResourceCache | null, counter: Graph3DResourceCounter): void {
  if (!cache) return
  disposeGeometry(cache.sphere, counter); disposeGeometry(cache.degradedSphere, counter); disposeGeometry(cache.shape, counter)
  disposeMaterial(cache.solid, counter); disposeMaterial(cache.outline, counter); disposeMaterial(cache.glow, counter)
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

export function graphNodeColor(node: SemanticGraphNodeView, theme: GraphTheme): THREE.Color {
  if (node.locked) return new THREE.Color('#737782')
  if (theme === 'kind') return new THREE.Color(node.kind === 'role' ? '#e8b44c' : node.kind === 'branch' ? '#67a7f5' : '#65c997')
  if (node.kind === 'role' && node.color) return new THREE.Color(node.color)
  const hue = [...node.roleId].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
  return new THREE.Color().setHSL(hue / 360, .58, .58)
}
