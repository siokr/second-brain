import type { SemanticGraphNodeView } from '@shared/graph-semantic'

export type GraphTheme = 'role' | 'kind'
export type GraphNodeSize = 'compact' | 'normal' | 'large'
export type GraphRendererPreference = 'auto' | '2d'
export type GraphAppearance = 'dark' | 'paper'
export interface GraphCamera { x: number; y: number; k: number }
export interface GraphUiPreferences {
  scope: 'all' | 'current'
  query: string
  hops: 0 | 1 | 2
  showParentEdges: boolean
  showReferenceEdges: boolean
  nodeSize: GraphNodeSize
  theme: GraphTheme
  rendererPreference: GraphRendererPreference
  camera: GraphCamera
  appearance: GraphAppearance
}
export type GraphPoint = SemanticGraphNodeView & {
  x: number
  y: number
  vx: number
  vy: number
  fixed: boolean
  fx?: number | null
  fy?: number | null
}
export type GraphSelection =
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
  | null
