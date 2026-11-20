import type { Database, Statement } from '../db/database'
import { InputError } from '../errors'

export type GraphLayoutKey = 'force-3d'

export interface GraphPosition {
  nodeId: string
  x: number
  y: number
  z: number
  fixed: true
}

export interface GraphPositionInput {
  scopeKey: string
  layoutKey: GraphLayoutKey
  nodeId: string
  x: number
  y: number
  z: number
  fixed: boolean
}

export interface GraphPreferencesRepository {
  listPositions(scopeKey: string, layoutKey: GraphLayoutKey): GraphPosition[]
  upsertPosition(input: GraphPositionInput): number
  deletePosition(scopeKey: string, layoutKey: GraphLayoutKey, nodeId: string): boolean
  clearPositions(scopeKey: string, layoutKey: GraphLayoutKey): number
  listExpanded(scopeKey: string): string[]
  setExpanded(scopeKey: string, branchId: string, pinned: boolean): number
}

interface PositionRow {
  node_id: string
  x: number
  y: number
  z: number
  fixed: number
}

function validToken(value: string, label: string, maxLength = 256): string {
  if (value !== value.trim() || value.length === 0 || value.length > maxLength || /[\u0000-\u001f\u007f\s]/u.test(value)) {
    throw new InputError(`invalid graph ${label}`)
  }
  return value
}

function scopeKey(value: string): string {
  validToken(value, 'scope', 128)
  if (value !== 'all' && !/^role:[^:]+$/u.test(value)) throw new InputError('invalid graph scope')
  return value
}

function scopeRoleId(scope: string): string | null {
  return scope === 'all' ? null : scope.slice('role:'.length)
}

function semanticNode(value: string): { kind: 'role' | 'branch' | 'entry'; id: string } {
  const match = /^(role|branch|entry):([^:\s]+)$/u.exec(validToken(value, 'node'))
  if (!match) throw new InputError('invalid graph node')
  return { kind: match[1] as 'role' | 'branch' | 'entry', id: match[2] }
}

function layoutKey(value: string): GraphLayoutKey {
  if (value !== 'force-3d') throw new InputError('invalid graph layout')
  return value
}

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new InputError('graph coordinates must be finite（有限数）')
  return value
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new InputError(`graph ${label} must be boolean`)
  return value
}

function changed(statement: Statement, params: Parameters<Statement['run']>[0]): boolean {
  return statement.run(params).changes > 0
}

export function createGraphPreferencesRepository(db: Database, now: () => number): GraphPreferencesRepository {
  const listPositionRows = db.prepare(
    `SELECT node_id, x, y, z, fixed
       FROM graph_node_position
      WHERE scope_key = :scopeKey AND layout_key = :layoutKey AND fixed = 1
      ORDER BY node_id ASC`
  )
  const upsertPosition = db.prepare(
    `INSERT INTO graph_node_position (scope_key, layout_key, node_id, x, y, z, fixed, updated_at)
     VALUES (:scopeKey, :layoutKey, :nodeId, :x, :y, :z, 1, :updatedAt)
     ON CONFLICT (scope_key, layout_key, node_id) DO UPDATE SET
       x = excluded.x, y = excluded.y, z = excluded.z, fixed = 1, updated_at = excluded.updated_at
     WHERE graph_node_position.x <> excluded.x OR graph_node_position.y <> excluded.y
        OR graph_node_position.z <> excluded.z OR graph_node_position.fixed <> 1`
  )
  const deletePosition = db.prepare(
    'DELETE FROM graph_node_position WHERE scope_key = :scopeKey AND layout_key = :layoutKey AND node_id = :nodeId'
  )
  const clearPositions = db.prepare(
    'DELETE FROM graph_node_position WHERE scope_key = :scopeKey AND layout_key = :layoutKey'
  )
  const listExpanded = db.prepare(
    `SELECT expansion.branch_id
       FROM graph_expansion AS expansion
       JOIN branch ON branch.id = expansion.branch_id AND branch.deleted_at IS NULL
      WHERE expansion.scope_key = :scopeKey AND expansion.pinned = 1
      ORDER BY expansion.branch_id ASC`
  )
  const upsertExpanded = db.prepare(
    `INSERT INTO graph_expansion (scope_key, branch_id, pinned, updated_at)
     VALUES (:scopeKey, :branchId, 1, :updatedAt)
     ON CONFLICT (scope_key, branch_id) DO UPDATE SET pinned = 1, updated_at = excluded.updated_at
     WHERE graph_expansion.pinned <> 1`
  )
  const deleteExpanded = db.prepare(
    'DELETE FROM graph_expansion WHERE scope_key = :scopeKey AND branch_id = :branchId'
  )
  const activeBranch = db.prepare(
    `SELECT 1 AS active FROM branch
      WHERE id = :branchId AND deleted_at IS NULL
        AND (:scopeRoleId IS NULL OR role_id = :scopeRoleId)`
  )
  const activeRoleNode = db.prepare(
    `SELECT 1 AS active FROM role
      WHERE id = :nodeId AND deleted_at IS NULL
        AND (:scopeRoleId IS NULL OR id = :scopeRoleId)`
  )
  const activeBranchNode = db.prepare(
    `SELECT 1 AS active FROM branch
      WHERE id = :nodeId AND deleted_at IS NULL
        AND (:scopeRoleId IS NULL OR role_id = :scopeRoleId)`
  )
  const activeEntryNode = db.prepare(
    `SELECT 1 AS active
       FROM entry JOIN branch ON branch.id = entry.primary_branch_id
      WHERE entry.id = :nodeId AND entry.deleted_at IS NULL AND branch.deleted_at IS NULL
        AND (:scopeRoleId IS NULL OR branch.role_id = :scopeRoleId)`
  )

  function requireActiveNode(scope: string, nodeId: string): void {
    const node = semanticNode(nodeId)
    const params = { nodeId: node.id, scopeRoleId: scopeRoleId(scope) }
    const statement = node.kind === 'role' ? activeRoleNode : node.kind === 'branch' ? activeBranchNode : activeEntryNode
    if (!statement.get(params)) throw new InputError(`active graph node not found in scope: ${nodeId}`)
  }

  return {
    listPositions(scope, layout) {
      const rows = listPositionRows.all<PositionRow>({ scopeKey: scopeKey(scope), layoutKey: layoutKey(layout) })
      return rows.map((row) => ({ nodeId: row.node_id, x: row.x, y: row.y, z: row.z, fixed: true }))
    },

    upsertPosition(input) {
      const fixed = boolean(input.fixed, 'fixed')
      const scope = scopeKey(input.scopeKey)
      const layout = layoutKey(input.layoutKey)
      const nodeId = validToken(input.nodeId, 'node')
      const x = finite(input.x)
      const y = finite(input.y)
      const z = finite(input.z)
      return db.transaction(() => {
        requireActiveNode(scope, nodeId)
        if (!fixed) return deletePosition.run({ scopeKey: scope, layoutKey: layout, nodeId }).changes
        return upsertPosition.run({ scopeKey: scope, layoutKey: layout, nodeId, x, y, z, updatedAt: now() }).changes
      })
    },

    deletePosition(scope, layout, nodeId) {
      return changed(deletePosition, {
        scopeKey: scopeKey(scope), layoutKey: layoutKey(layout), nodeId: validToken(nodeId, 'node')
      })
    },

    clearPositions(scope, layout) {
      return clearPositions.run({ scopeKey: scopeKey(scope), layoutKey: layoutKey(layout) }).changes
    },

    listExpanded(scope) {
      return listExpanded.all<{ branch_id: string }>({ scopeKey: scopeKey(scope) }).map((row) => row.branch_id)
    },

    setExpanded(scope, branchId, pinned) {
      const expanded = boolean(pinned, 'pinned')
      const base = { scopeKey: scopeKey(scope), branchId: validToken(branchId, 'branch') }
      return db.transaction(() => {
        if (!activeBranch.get({ branchId: base.branchId, scopeRoleId: scopeRoleId(base.scopeKey) })) {
          throw new InputError(`active branch not found in scope: ${base.branchId}`)
        }
        if (expanded) return upsertExpanded.run({ ...base, updatedAt: now() }).changes
        return deleteExpanded.run(base).changes
      })
    }
  }
}
