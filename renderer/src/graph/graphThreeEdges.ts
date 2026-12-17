import * as THREE from 'three'
import type { SemanticGraphEdgeView } from '@shared/graph-semantic'
import type { GraphPoint3D, GraphSelection } from './types'

export interface Graph3DEdgeBuffers {
  positions: Float32Array
  colors: Float32Array
}

export interface Graph3DEdgeWriteOptions {
  edges: SemanticGraphEdgeView[]
  pointById: Map<string, GraphPoint3D>
  selection: GraphSelection
  colors: { parent: THREE.Color; reference: THREE.Color; selected: THREE.Color }
  geometry: THREE.BufferGeometry | null
  buffers: Graph3DEdgeBuffers
}

/** 把当前边表写进 lineSegments 的位置 / 颜色缓冲（含按需扩容与更新标记）。 */
export function writeGraph3DEdges(options: Graph3DEdgeWriteOptions): void {
  const { edges, pointById, selection, colors, geometry, buffers } = options
  const required = edges.length * 6
  if (buffers.positions.length < required) {
    buffers.positions = new Float32Array(required)
    buffers.colors = new Float32Array(required)
    geometry?.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3))
    geometry?.setAttribute('color', new THREE.BufferAttribute(buffers.colors, 3))
  }
  let offset = 0
  for (const edge of edges) {
    const a = pointById.get(edge.source), b = pointById.get(edge.target)
    if (!a || !b) continue
    buffers.positions[offset] = a.x; buffers.positions[offset + 1] = a.y; buffers.positions[offset + 2] = a.z
    buffers.positions[offset + 3] = b.x; buffers.positions[offset + 4] = b.y; buffers.positions[offset + 5] = b.z
    const selected = selection?.kind === 'edge' && selection.id === edge.id
    const color = selected ? colors.selected : edge.kind === 'reference' ? colors.reference : colors.parent
    buffers.colors[offset] = color.r; buffers.colors[offset + 1] = color.g; buffers.colors[offset + 2] = color.b
    buffers.colors[offset + 3] = color.r; buffers.colors[offset + 4] = color.g; buffers.colors[offset + 5] = color.b
    offset += 6
  }
  geometry?.setDrawRange(0, offset / 3)
  const positionAttribute = geometry?.getAttribute('position'), colorAttribute = geometry?.getAttribute('color')
  if (positionAttribute) positionAttribute.needsUpdate = true
  if (colorAttribute) colorAttribute.needsUpdate = true
  geometry?.computeBoundingSphere()
}
