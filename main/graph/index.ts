/** Legacy S12 graph bridge. New graph consumers use the renderer-neutral view-model. */
import type { Repositories } from '../repos'
import { layoutGraph, type GraphLayout } from './layout'
import {
  buildGraphView,
  type BranchGraphNode,
  type EntryGraphNode,
  type GraphView,
  type RoleGraphNode
} from './view-model'

export interface GraphData {
  layout: GraphLayout
  vaultLocked: boolean
  lockedBranches: number
  message: string
}

export interface BuildGraphOptions {
  repos: Repositories
  vaultLocked: boolean
}

/** Keep the old IPC contract alive through exactly one semantic-to-layout adapter. */
export function buildGraph(options: BuildGraphOptions): GraphData {
  const roles = options.repos.roles.list()
  const branches = roles.flatMap((role) => options.repos.branches.listByRole(role.id))
  const semantic = buildGraphView({
    ...options,
    scope: { kind: 'all' },
    expandedBranchIds: branches.map((branch) => branch.id),
    showParentEdges: true,
    showReferenceEdges: true
  })
  const layout = adaptGraphViewToLayout(semantic)
  const lockedBranches = new Set(
    semantic.nodes
      .filter((node): node is EntryGraphNode => node.kind === 'entry' && node.locked)
      .map((node) => node.branchId)
  ).size
  return {
    layout,
    vaultLocked: options.vaultLocked,
    lockedBranches,
    message: buildMessage(semantic, layout, lockedBranches)
  }
}

export function adaptGraphViewToLayout(view: GraphView): GraphLayout {
  const roles = view.nodes.filter((node): node is RoleGraphNode => node.kind === 'role')
  const branches = view.nodes.filter((node): node is BranchGraphNode => node.kind === 'branch')
  const entries = view.nodes.filter((node): node is EntryGraphNode => node.kind === 'entry')
  const entriesByNodeId = new Map(entries.map((node) => [node.id, node]))
  const branchesByNodeId = new Map(branches.map((node) => [node.id, node]))

  const layout = layoutGraph({
    roles: roles.map((node) => ({ id: node.sourceId, name: node.label ?? '', color: node.color })),
    branches: branches.map((node) => ({
      id: node.sourceId,
      roleId: node.roleId,
      parentId: node.parentId,
      name: node.label ?? '',
      security: node.security,
      sort: node.sort
    })),
    entryCounts: new Map(branches.map((node) => [node.sourceId, node.entryCount])),
    encryptedBranches: new Set(branches.filter((node) => node.security === 'encrypted' || node.security === 'strict').map((node) => node.sourceId)),
    refs: view.edges
      .filter((edge) => edge.kind === 'reference')
      .flatMap((edge) => {
        const entry = entriesByNodeId.get(edge.source)
        const target = branchesByNodeId.get(edge.target)
        return entry && target
          ? [{ id: edge.id.slice('reference:'.length), entryId: entry.sourceId, branchId: target.sourceId, note: edge.note, weight: edge.weight ?? 0 }]
          : []
      }),
    entryHome: new Map(entries.map((node) => [node.sourceId, node.branchId])),
    entryTitles: new Map(entries.filter((node) => node.label !== null).map((node) => [node.sourceId, node.label as string])),
    locked: view.counts.lockedEntries > 0
  })
  return { ...layout, skippedRefs: view.counts.skippedDeletedReferences }
}

function buildMessage(view: GraphView, layout: GraphLayout, lockedBranches: number): string {
  if (view.counts.roles === 0) return '还没有角色。先在「树」里建一个角色，这里就会出现关系图。'
  if (view.counts.branches === 0) return `${view.counts.roles} 个角色，但还没有分支。`

  const refEdges = layout.edges.filter((edge) => edge.kind === 'ref').length
  const parts = [`${view.counts.roles} 个角色 · ${view.counts.branches} 个分支`]
  parts.push(refEdges === 0 ? '还没有旁支引用' : `${refEdges} 条引用连线`)
  if (view.counts.skippedDeletedReferences > 0) parts.push(`${view.counts.skippedDeletedReferences} 条引用指向已删条目，未画`)
  if (lockedBranches > 0) parts.push(`${lockedBranches} 个加密分支的标题已加密，解锁后可显示`)
  else if (view.counts.references > 0 && refEdges === 0) parts.push('引用都指向同一分支，没有跨分支连线')
  return parts.join('，') + '。'
}

export * from './view-model'
