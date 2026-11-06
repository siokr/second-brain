/**
 * 关系图的布局与数据装配（S12，用户 2026-11-06 定：纯手写 SVG，不引第三方库）。
 *
 * ## 为什么布局在主进程侧
 *
 * 坐标计算是纯数学，跟"怎么画"无关。放在这里的好处：
 * - 可以直接测（断言节点位置、连线端点、防重叠）
 * - 渲染层只负责把已有坐标画出来，不掺业务判断
 * - 将来要换布局算法（力导向、分层），只改这一处，界面不用动
 *
 * ## 布局方式：分层树 + 引用弧线
 *
 * 节点是**分支**（不是条目）：分支是稳定的骨架，条目数量随时在变。
 * 树的层级来自 parentId，横向按兄弟顺序排开。
 * 引用（ref）画成节点之间的连线——这才是"关系视图"相对"分支树"的增量。
 *
 * ## 为什么不用力导向
 *
 * D20 定了零运行时依赖。力导向要引 d3-force（或自己写一套物理模拟），
 * 而且结果**不确定**：同样的数据每次打开位置不同，用户会迷失方向。
 * 分层布局是确定性的——同一个库每次看到同一张图，这对"记忆系统"更重要。
 *
 * ## 加密分支的处理
 *
 * 加密分支的**名字**是明文的（D31 只加密条目内容，分支名/角色名不加密），
 * 所以节点可以照常显示。但节点上标一个锁标记，让用户知道里面的条目看不到。
 */

export interface GraphNode {
  id: string
  /** 显示名 */
  label: string
  kind: 'role' | 'branch'
  /** 所属角色 id（角色节点为自己） */
  roleId: string
  /** 所属角色名（渲染层按它把角色色 hash 出来，与左栏/分支树保持同一个颜色） */
  roleName: string
  /** 角色自定义色；null = 渲染层按角色名 hash */
  color: string | null
  security: 'public' | 'shared' | 'encrypted' | 'strict'
  /** 该分支下的条目数（角色节点为所有分支之和） */
  entryCount: number
  /** 层级（0 = 角色） */
  depth: number
  x: number
  y: number
  /** 节点框宽度（按名字估；渲染和防重叠都以此为准） */
  width: number
  locked: boolean
}

export interface GraphEdge {
  id: string
  /** 'tree' = 父子关系，'ref' = 旁支引用 */
  kind: 'tree' | 'ref'
  from: string
  to: string
  /** 引用连线带权重（0–1），用来画粗细 */
  weight?: number
  /** 引用上的备注（鼠标悬停显示） */
  note?: string | null
  /** 引用指向的条目标题（悬停用；读不出来时为 null） */
  entryTitle?: string | null
}

export interface GraphLayout {
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** 画布范围（供 SVG viewBox 用） */
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
  /** 被跳过的引用数（条目内容读不出来时无法确定标题，但仍然画线） */
  skippedRefs: number
}

/** 布局常量。改这里等于改整张图的密度 */
export const LAYOUT = {
  nodeHeight: 34,
  /** 同层节点的最小水平间距 */
  gapX: 18,
  /** 层与层之间的垂直间距 */
  gapY: 22,
  /** 角色根节点额外留白（和其他角色的树分开） */
  roleGapX: 56
} as const

/**
 * 计算布局。
 *
 * 输入是已排好序的分支（同层的顺序就是横向顺序），输出带坐标的节点。
 * 算法：递归后序遍历，叶子占据连续槽位，父节点居中于其子节点之上。
 * 这是标准的树布局，结果是确定性的。
 */
export function layoutGraph(input: {
  roles: { id: string; name: string; color: string | null }[]
  branches: {
    id: string
    roleId: string
    parentId: string | null
    name: string
    security: 'public' | 'shared' | 'encrypted' | 'strict'
    sort: number
  }[]
  /** 分支 id → 条目数 */
  entryCounts: Map<string, number>
  /** 分支 id → 是否含加密内容（用于画锁标） */
  encryptedBranches: Set<string>
  refs: {
    id: string
    entryId: string
    branchId: string
    note: string | null
    weight: number
  }[]
  /** 条目 id → 它的主分支 id（引用连线要连到主分支） */
  entryHome: Map<string, string>
  /** 条目 id → 标题（悬停显示） */
  entryTitles: Map<string, string>
  /** 已锁定时加密分支的条目数（供节点上标注） */
  locked: boolean
}): GraphLayout {
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  let skippedRefs = 0

  const byRole = new Map<string, typeof input.branches>()
  for (const branch of input.branches) {
    const list = byRole.get(branch.roleId) ?? []
    list.push(branch)
    byRole.set(branch.roleId, list)
  }

  /* ── 每个角色一棵树，从左到右并排（各自从 y=0 往下长） ──
   *
   * 为什么并排而不是从上往下堆：每个角色本来就是一棵独立的树，
   * 上下堆出来是一条又长又窄的链，横向一大片空白白白浪费，
   * 而且看图的人会误以为「体检报告」和下一行的「社畜」是相连的。 */
  let cursorX = 0

  for (const role of input.roles) {
    const branches = byRole.get(role.id) ?? []
    const roots = branches.filter((b) => !b.parentId).sort((a, b) => a.sort - b.sort)

    /* 所有角色的树顶对齐在同一行 */
    const roleY = 0

    /* 先算子树宽度，再分配 x —— 递归一遍 */
    const childrenOf = new Map<string | null, typeof branches>()
    for (const branch of branches) {
      const list = childrenOf.get(branch.parentId) ?? []
      list.push(branch)
      childrenOf.set(branch.parentId, list)
    }
    for (const list of childrenOf.values()) list.sort((a, b) => a.sort - b.sort)

    const subtreeWidth = new Map<string, number>()
    const measure = (branchId: string): number => {
      const kids = childrenOf.get(branchId) ?? []
      if (kids.length === 0) {
        const w = nodeWidth(input.branches.find((b) => b.id === branchId)?.name ?? '')
        subtreeWidth.set(branchId, w)
        return w
      }
      let total = 0
      for (const kid of kids) total += measure(kid.id) + LAYOUT.gapX
      total -= LAYOUT.gapX
      const own = nodeWidth(input.branches.find((b) => b.id === branchId)?.name ?? '')
      const w = Math.max(total, own)
      subtreeWidth.set(branchId, w)
      return w
    }
    for (const root of roots) measure(root.id)

    /* 这一列的总宽 = 所有根子树槽位之和 */
    let roleWidth = 0
    for (const root of roots) roleWidth += subtreeWidth.get(root.id) ?? 0
    if (roots.length > 1) roleWidth += LAYOUT.gapX * (roots.length - 1)
    roleWidth = Math.max(roleWidth, nodeWidth(role.name))

    const columnLeft = cursorX

    /* 角色节点居中在自己那一列之上 */
    nodes.push({
      id: role.id,
      label: role.name,
      kind: 'role',
      roleId: role.id,
      roleName: role.name,
      color: role.color,
      security: 'public',
      entryCount: branches.reduce((sum, b) => sum + (input.entryCounts.get(b.id) ?? 0), 0),
      depth: 0,
      x: columnLeft + roleWidth / 2,
      y: roleY,
      width: nodeWidth(role.name),
      locked: false
    })

    /*
     * 在 [left, left + 槽宽] 里放下整棵子树，返回本节点中心 x。
     *
     * 子节点整体居中于槽位，本节点也居中于槽位——两者都居中，
     * 所以「父节点居中在子节点之上」和「节点不出槽位」同时成立，
     * 槽位之间又互不相交，于是不会重叠。
     */
    const place = (branchId: string, depth: number, left: number): number => {
      const kids = childrenOf.get(branchId) ?? []
      const slot = subtreeWidth.get(branchId) ?? 0
      const self = input.branches.find((b) => b.id === branchId)!

      let kidsTotal = 0
      for (const kid of kids) kidsTotal += subtreeWidth.get(kid.id) ?? 0
      if (kids.length > 1) kidsTotal += LAYOUT.gapX * (kids.length - 1)

      let cursor = left + (slot - kidsTotal) / 2
      for (const kid of kids) {
        place(kid.id, depth + 1, cursor)
        edges.push({ id: `t:${branchId}:${kid.id}`, kind: 'tree', from: branchId, to: kid.id })
        cursor += (subtreeWidth.get(kid.id) ?? 0) + LAYOUT.gapX
      }

      const center = left + slot / 2
      nodes.push({
        id: branchId,
        label: self.name,
        kind: 'branch',
        roleId: role.id,
        roleName: role.name,
        color: role.color,
        security: self.security,
        entryCount: input.entryCounts.get(branchId) ?? 0,
        depth,
        x: center,
        y: roleY + depth * (LAYOUT.nodeHeight + LAYOUT.gapY),
        width: nodeWidth(self.name),
        locked: input.encryptedBranches.has(branchId)
      })
      return center
    }

    let rootX = columnLeft
    for (const root of roots) {
      place(root.id, 1, rootX)
      rootX += (subtreeWidth.get(root.id) ?? 0) + LAYOUT.gapX
    }

    /* 下一列的起点 */
    cursorX = columnLeft + roleWidth + LAYOUT.roleGapX
  }

  /* ── 引用连线 ────────────────────────────────────────
   * 从「条目所在的主分支」连到「引用挂载的分支」。
   * 同一个条目可能被挂到多个分支，每条 ref 一条线。 */
  const nodeIds = new Set(nodes.filter((n) => n.kind === 'branch').map((n) => n.id))
  for (const ref of input.refs) {
    const from = input.entryHome.get(ref.entryId)
    const to = ref.branchId
    if (!from || !nodeIds.has(from) || !nodeIds.has(to)) {
      skippedRefs += 1
      continue
    }
    /* 自己挂自己 = 没有信息量，跳过 */
    if (from === to) continue

    edges.push({
      id: `r:${ref.id}`,
      kind: 'ref',
      from,
      to,
      weight: ref.weight,
      note: ref.note,
      entryTitle: input.entryTitles.get(ref.entryId) ?? null
    })
  }

  /* 补上 tree 连线里可能漏的（根节点没有父）——已经在上面的 place 里加了 */

  const bounds = computeBounds(nodes)
  return { nodes, edges, bounds, skippedRefs }
}

/** 节点宽度：按名字长度估（中文字符占两格） */
export function nodeWidth(name: string): number {
  let units = 0
  for (const ch of name) units += ch.charCodeAt(0) > 127 ? 2 : 1
  return Math.max(72, Math.min(220, 22 + units * 7))
}

function computeBounds(nodes: GraphNode[]): { minX: number; minY: number; maxX: number; maxY: number } {
  if (nodes.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    minX = Math.min(minX, node.x - node.width / 2)
    maxX = Math.max(maxX, node.x + node.width / 2)
    minY = Math.min(minY, node.y)
    maxY = Math.max(maxY, node.y + LAYOUT.nodeHeight)
  }
  return { minX, minY, maxX, maxY }
}
