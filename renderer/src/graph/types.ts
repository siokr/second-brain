import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '@shared/graph-semantic'

export type GraphTheme = 'role' | 'kind'
export type GraphNodeSize = 'compact' | 'normal' | 'large'
export interface GraphUiPreferences {
  scope: 'all' | 'current'
  query: string
  hops: 0 | 1 | 2
  showParentEdges: boolean
  showReferenceEdges: boolean
  nodeSize: GraphNodeSize
  theme: GraphTheme
}
export type GraphPoint = SemanticGraphNodeView & {
  x: number
  y: number
  vx: number
  vy: number
  fixed: boolean
}
export type GraphSelection =
  | { kind: 'node'; value: SemanticGraphNodeView }
  | { kind: 'edge'; value: SemanticGraphEdgeView }
  | null
