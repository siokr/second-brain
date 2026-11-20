import type { SecurityLevel } from './domain'

export type SemanticGraphNodeKind = 'role' | 'branch' | 'entry'
export type SemanticGraphEdgeKind = 'parent' | 'reference'

interface SemanticGraphNodeBase {
  id: string
  sourceId: string
  label: string | null
  roleId: string
  locked: boolean
  referenceCount: number
}

export interface SemanticRoleGraphNodeView extends SemanticGraphNodeBase {
  kind: 'role'
  color: string | null
  entryCount: number
}

export interface SemanticBranchGraphNodeView extends SemanticGraphNodeBase {
  kind: 'branch'
  parentId: string | null
  security: SecurityLevel
  entryCount: number
  sort: number
}

export interface SemanticEntryGraphNodeView extends SemanticGraphNodeBase {
  kind: 'entry'
  branchId: string
  security: SecurityLevel
}

export type SemanticGraphNodeView =
  | SemanticRoleGraphNodeView
  | SemanticBranchGraphNodeView
  | SemanticEntryGraphNodeView

interface SemanticGraphEdgeBase {
  id: string
  source: string
  target: string
}

export interface SemanticParentGraphEdgeView extends SemanticGraphEdgeBase {
  kind: 'parent'
  weight: null
  note: null
  entryId: null
}

export interface SemanticReferenceGraphEdgeView extends SemanticGraphEdgeBase {
  kind: 'reference'
  weight: number | null
  note: string | null
  entryId: string
}

export type SemanticGraphEdgeView = SemanticParentGraphEdgeView | SemanticReferenceGraphEdgeView
