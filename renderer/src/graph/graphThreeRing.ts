import * as THREE from 'three'
import type { GraphPoint3D, GraphSelection } from './types'
import type { Graph3DResourceCache } from './graphThreeVisuals'

/**
 * 选中环：与节点外观无关、始终正对镜头的圆环。
 * 从前 3D 的选中反馈只有「稍微放大 1.35 倍」——三种外观都不明显，看起来像显示 bug；
 * 2D 与结构布局原本就有独立的选中环，这里让 3D 也一致。
 */
export function ensureSelectionRing(scene: THREE.Scene, cache: Graph3DResourceCache, ring: THREE.Mesh | null): THREE.Mesh {
  if (ring) return ring
  const mesh = new THREE.Mesh(cache.ring, cache.ringMaterial)
  mesh.visible = false
  mesh.raycast = () => undefined
  scene.add(mesh)
  return mesh
}

/** 让选中环跟着选中的点走；圆环几何在 XY 平面，复制镜头四元数就会正对镜头。 */
export function placeSelectionRing(
  ring: THREE.Mesh | null,
  points: GraphPoint3D[],
  selection: GraphSelection,
  camera: THREE.Camera | null,
  radius: number
): boolean {
  const selected = selection?.kind === 'node' ? points.find(point => point.id === selection.id) : undefined
  const visible = Boolean(selected && camera)
  if (ring) {
    ring.visible = visible
    if (selected && camera) {
      ring.position.set(selected.x, selected.y, selected.z)
      ring.quaternion.copy(camera.quaternion)
      ring.scale.setScalar(radius * 1.35 + 1.6)
    }
  }
  return visible
}
