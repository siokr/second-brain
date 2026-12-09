import type { GraphCamera3D, GraphPoint3D } from './types'
import type { PointerOwner } from './graphPointerOwnership'

export type Graph3DAction = PointerOwner & {
  mode: 'node' | 'rotate' | 'pan'
  point?: GraphPoint3D
  label: boolean
  fixed?: boolean
  x: number
  y: number
  moved: boolean
  startOrbit: GraphCamera3D
  startPoint?: { x: number; y: number; z: number; fx?: number | null; fy?: number | null; fz?: number | null }
}
