import type { SemanticGraphNodeView } from '@shared/graph-semantic'

export type GraphTheme = 'role' | 'kind'
export type GraphNodeSize = 'compact' | 'normal' | 'large'
export type GraphNodeStyle = 'constellation' | 'outline' | 'shape'
export type GraphContrast = 'balanced' | 'high'
export type GraphWorkbenchTab = 'details' | 'settings'
export type GraphRendererPreference = 'auto' | '3d' | '2d'
export type GraphAppearance = 'dark' | 'paper'
export type GraphMode = 'force' | 'tree-vertical' | 'tree-horizontal' | 'radial' | 'mind-map'
export interface GraphCamera { x: number; y: number; k: number }
export interface GraphCamera3D { yaw: number; pitch: number; distance: number; targetX: number; targetY: number; targetZ: number }
export interface GraphUiPreferences {
  scope: 'all' | 'current'
  query: string
  hops: 0 | 1 | 2
  showParentEdges: boolean
  showReferenceEdges: boolean
  nodeSize: GraphNodeSize
  nodeStyle: GraphNodeStyle
  contrast: GraphContrast
  workbenchTab: GraphWorkbenchTab
  theme: GraphTheme
  rendererPreference: GraphRendererPreference
  camera: GraphCamera
  camera3d: GraphCamera3D
  appearance: GraphAppearance
  mode: GraphMode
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
export type GraphPoint3D = SemanticGraphNodeView & {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  fx?: number | null
  fy?: number | null
  fz?: number | null
}
export type GraphSelection =
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
  | null
