import type { SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphPoint3D } from './types'

type StoredPoint = { x: number; y: number; z: number; fixed?: boolean }

export function createGraph3DPoints(
  nodes: SemanticGraphNodeView[],
  positions: Map<string, StoredPoint>,
  sessionPositions: Map<string, StoredPoint>,
  previous: Map<string, GraphPoint3D>
): GraphPoint3D[] {
  return nodes.map((node, index) => {
    const saved = positions.get(node.id)
    const session = sessionPositions.get(node.id)
    const old = previous.get(node.id)
    const radius = 14 * Math.cbrt(index + 1)
    const phi = index * 2.399963
    const z = ((index * 37) % 19 - 9) * 3
    const x = saved?.x ?? session?.x ?? old?.x ?? Math.cos(phi) * radius
    const y = saved?.y ?? session?.y ?? old?.y ?? Math.sin(phi) * radius
    const point: GraphPoint3D = { ...node, x, y, z: saved?.z ?? session?.z ?? old?.z ?? z, vx: 0, vy: 0, vz: 0 }
    if (saved?.fixed || session) {
      point.fx = point.x
      point.fy = point.y
      point.fz = point.z
    }
    return point
  })
}
