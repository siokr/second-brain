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
  /** 有内容因锁定没画出来。只给布尔，不给分支数或条目数——D51 */
  hasLockedBranches: boolean
  message: string
}

export interface BuildGraphOptions {
  repos: Repositories
  vaultLocked: boolean
}

/** Keep the old IPC contract alive through exactly one semantic-to-layout adapter. */
export function buildGraph(options: BuildGraphOptions): GraphData {
  const semantic = buildGraphView({
    ...options,
    scope: { kind: 'all' },
    expandedBranchIds: [],
    includeReferencedEntries: true,
    showParentEdges: true,
    showReferenceEdges: true
  })
  const layout = adaptGraphViewToLayout(semantic)
  return {
    layout,
    vaultLocked: options.vaultLocked,
    hasLockedBranches: semantic.counts.hasLocked,
    message: buildMessage(semantic, layout, semantic.counts.hasLocked)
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
    locked: view.counts.hasLocked
  })
  return { ...layout, skippedRefs: view.counts.skippedDeletedReferences }
}

function buildMessage(view: GraphView, layout: GraphLayout, hasLocked: boolean): string {
  if (view.counts.roles === 0) return '还没有角色。先在「树」里建一个角色，这里就会出现关系图。'
  if (view.counts.branches === 0) return `${view.counts.roles} 个角色，但还没有分支。`

  const refEdges = layout.edges.filter((edge) => edge.kind === 'ref').length
  const parts = [view.counts.visibleOnly ? '以下只统计可见内容' : '', `${view.counts.roles} 个角色 · ${view.counts.branches} 个分支`].filter(Boolean)
  parts.push(refEdges === 0 ? '还没有旁支引用' : `${refEdges} 条引用连线`)
  if (view.counts.skippedDeletedReferences > 0) parts.push(`${view.counts.skippedDeletedReferences} 条引用指向已删条目，未画`)
  if (hasLocked) parts.push('有加密内容未显示，解锁后可显示')
  else if (view.counts.references > 0 && refEdges === 0) parts.push('引用都指向同一分支，没有跨分支连线')
  return parts.join('，') + '。'
}

export * from './view-model'
