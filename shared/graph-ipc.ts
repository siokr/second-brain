import type { SemanticGraphEdgeView, SemanticGraphNodeView } from './graph-semantic'

export type GraphScopeKey = 'all' | `role:${string}`
export type GraphLayoutKey = 'force-3d'
export interface GraphQuery { scopeKey: GraphScopeKey; showParentEdges: boolean; showReferenceEdges: boolean; query: string; focusNodeId: string | null; hops: 0 | 1 | 2; expandedBranchIds?: string[] }
export interface GraphPositionInput { scopeKey: GraphScopeKey; layoutKey: GraphLayoutKey; nodeId: string; x: number; y: number; z: number; fixed: boolean }
export interface GraphPositionView { nodeId: string; x: number; y: number; z: number; fixed: true }
export interface GraphViewPayload {
  nodes: SemanticGraphNodeView[]; edges: SemanticGraphEdgeView[]
  counts: { roles: number; branches: number; entries: number; references: number; visibleOnly: boolean; hasLocked: boolean; skippedDeletedReferences: number }
}
export type GraphFailure = { ok: false; code: 'INVALID_INPUT' | 'INTERNAL'; message: string; hint: string }
export type GraphQueryOutcome = { ok: true; graph: GraphViewPayload; positions: GraphPositionView[]; pinnedBranchIds: string[] } | GraphFailure
export type GraphWriteOutcome = { ok: true; changed: number } | GraphFailure
