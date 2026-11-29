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

export function createGraph3DResourceCache(): Graph3DResourceCache {
  return {
    sphere: new THREE.SphereGeometry(1, 12, 8),
    degradedSphere: new THREE.SphereGeometry(1, 6, 4),
    shape: new THREE.BoxGeometry(1.55, 1.55, 1.55),
    solid: new THREE.MeshBasicMaterial({ vertexColors: true }),
    outline: new THREE.MeshBasicMaterial({ vertexColors: true, wireframe: true }),
    glow: new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })
  }
}

export function disposeGraph3DResourceCache(cache: Graph3DResourceCache | null): void {
  if (!cache) return
  cache.sphere.dispose(); cache.degradedSphere.dispose(); cache.shape.dispose()
  cache.solid.dispose(); cache.outline.dispose(); cache.glow.dispose()
}

export function graphNodeColor(node: SemanticGraphNodeView, theme: GraphTheme): THREE.Color {
  if (node.locked) return new THREE.Color('#737782')
  if (theme === 'kind') return new THREE.Color(node.kind === 'role' ? '#e8b44c' : node.kind === 'branch' ? '#67a7f5' : '#65c997')
  if (node.kind === 'role' && node.color) return new THREE.Color(node.color)
  const hue = [...node.roleId].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
  return new THREE.Color().setHSL(hue / 360, .58, .58)
}
