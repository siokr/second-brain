/**
 * 关系视图的数据装配（S12）。
 *
 * `layout.ts` 只管"坐标怎么算"，这里管"数据从哪来"。
 * 分开的理由：布局是纯函数，可以在测试里随便造输入验证；
 * 装配要碰仓储，逻辑是"把库里的表拼成图"，两者的错法完全不同。
 *
 * ## 锁定时图还是画
 *
 * 加密分支锁定后**节点照画**：分支名、父子关系、条目数、引用关系全在明文列里
 * （D31 只加密条目的 title / body_md / fields）。看不到的只有条目标题。
 * 所以锁定时给加密节点标锁，引用连线的悬停标题给 null，图的结构不残缺。
 *
 * 这和 S9 导出、S11 搜索的处理不同——那两个是"数据出不来就得说缺了多少"；
 * 这里是"结构本来就是明的，缺的只是标题"，所以不报 incomplete，
 * 只在节点上标锁、在标题位置显示「已加密」。
 */
import type { Branch, Role } from '../../shared/domain'
import { isSensitiveLevel } from '../../shared/domain'
import type { Repositories } from '../repos'
import { layoutGraph, type GraphLayout } from './layout'

export interface GraphData {
  layout: GraphLayout
  /** 保险库是否锁定（界面据此说明"标题看得到/看不到"） */
  vaultLocked: boolean
  /** 有几个加密分支的标题因锁定读不出来 */
  lockedBranches: number
  /** 界面上的一句话说明。**不允许为空**：用户永远知道自己在看什么 */
  message: string
}

export interface BuildGraphOptions {
  repos: Repositories
  /** 保险库是否锁定。锁定时加密分支的条目标题读不出来 */
  vaultLocked: boolean
}

/**
 * 从仓储装配出关系图。
 *
 * 顺序：角色 → 分支 → 每分支条目数 → 引用 → 引用条目所在分支与标题。
 */
export function buildGraph(options: BuildGraphOptions): GraphData {
  const { repos, vaultLocked } = options

  const roles: Role[] = repos.roles.list()
  const branches: Branch[] = roles.flatMap((role) => repos.branches.listByRole(role.id))

  const entryCounts = new Map<string, number>()
  for (const branch of branches) {
    entryCounts.set(branch.id, repos.entries.countByBranch(branch.id))
  }

  /* 加密分支 = 密级本身敏感。锁定与否不影响"这是个加密分支"这个事实，
   * 只影响标题能不能读出来。所以这个集合不随 vaultLocked 变。 */
  const encryptedBranches = new Set<string>(
    branches.filter((b) => isSensitiveLevel(b.security)).map((b) => b.id)
  )

  /* 引用表是明文（只有条目内容加密），所以锁定时引用连线照样画得出来 */
  const refs = branches.flatMap((branch) =>
    repos.refs.listByBranch(branch.id).map((ref) => ({
      id: ref.id,
      entryId: ref.entryId,
      branchId: ref.branchId,
      note: ref.note,
      weight: ref.weight
    }))
  )

  /* 引用指向的条目：只查被引用到的，不查全库 */
  const entryHome = new Map<string, string>()
  const entryTitles = new Map<string, string>()
  let lockedBranches = 0
  const seenLocked = new Set<string>()

  for (const ref of refs) {
    if (entryHome.has(ref.entryId)) continue

    const entry = repos.entries.get(ref.entryId)
    if (!entry) continue // 条目已删：连线会由 layout 计入 skippedRefs

    /* primaryBranchId 是明文列，锁定时也知道 —— 所以线画得出来 */
    entryHome.set(entry.id, entry.primaryBranchId)

    /* 标题读不出来时**不塞占位串**：让 layout 输出 null，
     * 由渲染层决定显示什么。塞「▣ 已加密」进数据层，将来导出/悬停
     * 任何地方都会把占位符当成真标题。 */
    if (entry.locked) {
      if (!seenLocked.has(entry.primaryBranchId)) {
        seenLocked.add(entry.primaryBranchId)
        lockedBranches += 1
      }
      continue
    }
    entryTitles.set(entry.id, entry.title)
  }

  const layout = layoutGraph({
    roles: roles.map((r) => ({ id: r.id, name: r.name, color: r.color })),
    branches: branches.map((b) => ({
      id: b.id,
      roleId: b.roleId,
      parentId: b.parentId,
      name: b.name,
      security: b.security,
      sort: b.sort
    })),
    entryCounts,
    encryptedBranches,
    refs,
    entryHome,
    entryTitles,
    locked: vaultLocked
  })

  return {
    layout,
    vaultLocked,
    lockedBranches,
    message: buildMessage(roles.length, branches.length, refs.length, layout, lockedBranches)
  }
}

function buildMessage(
  roleCount: number,
  branchCount: number,
  refCount: number,
  layout: GraphLayout,
  lockedBranches: number
): string {
  if (roleCount === 0) return '还没有角色。先在「树」里建一个角色，这里就会出现关系图。'
  if (branchCount === 0) return `${roleCount} 个角色，但还没有分支。`

  const refEdges = layout.edges.filter((e) => e.kind === 'ref').length
  const parts = [`${roleCount} 个角色 · ${branchCount} 个分支`]
  parts.push(refEdges === 0 ? '还没有旁支引用' : `${refEdges} 条引用连线`)

  if (layout.skippedRefs > 0) {
    parts.push(`${layout.skippedRefs} 条引用指向已删条目，未画`)
  }
  if (lockedBranches > 0) {
    parts.push(`${lockedBranches} 个加密分支的标题已加密，解锁后可显示`)
  } else if (refCount > 0 && refEdges === 0) {
    parts.push('引用都指向同一分支，没有跨分支连线')
  }

  return parts.join('，') + '。'
}
