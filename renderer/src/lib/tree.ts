import type { Branch } from '@shared/domain'

export interface BranchNode {
  branch: Branch
  depth: number
  hasChildren: boolean
  collapsed: boolean
  isLast: boolean
}

/**
 * 把扁平的 branch 列表折成带层级信息的节点序列（U11）。
 * 折叠的节点只影响其后代是否出现在结果里，不改数据。
 */
export function buildTreeNodes(branches: Branch[], collapsedIds: string[]): BranchNode[] {
  const byParent = new Map<string | null, Branch[]>()
  for (const branch of branches) {
    const key = branch.parentId ?? null
    const list = byParent.get(key) ?? []
    list.push(branch)
    byParent.set(key, list)
  }

  const collapsed = new Set(collapsedIds)
  const out: BranchNode[] = []

  const walk = (parentId: string | null, depth: number): void => {
    const siblings = byParent.get(parentId) ?? []
    siblings.forEach((branch, index) => {
      const kids = byParent.get(branch.id) ?? []
      const isCollapsed = collapsed.has(branch.id)
      out.push({
        branch,
        depth,
        hasChildren: kids.length > 0,
        collapsed: isCollapsed,
        isLast: index === siblings.length - 1
      })
      if (!isCollapsed) walk(branch.id, depth + 1)
    })
  }

  walk(null, 0)
  return out
}
