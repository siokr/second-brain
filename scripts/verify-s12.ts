/**
 * S12 验收：基础 2D 关系视图（用户 2026-11-06 定：纯手写 SVG，不引第三方库）。
 *
 * 判据：
 *   ① 布局是**确定性的**：同一份数据每次算出同一张图（不是随机抖动）
 *   ② 节点两两不重叠，全部落在 bounds 里
 *   ③ 父子关系：子节点比父节点低一层，父节点居中于子节点整体之上
 *   ④ 引用连线：连到「条目所在分支 → 引用挂载分支」，带权重/备注/标题
 *   ⑤ 自引用不画线、也不算"跳过"；指向不存在节点的引用计入 skippedRefs
 *   ⑥ 加密分支：节点照画，标锁；锁定时标题是 null 而不是占位串
 *   ⑦ 条目数走 COUNT(*)，不受 listByBranch 的 200 条上限影响
 *   ⑧ 任何状态下 message 都不为空（用户永远知道自己在看什么）
 *
 * 为什么①要单独测：关系图最容易"看起来没问题但其实每次都不一样"，
 * 而这对记忆系统是致命的——同一个库每天长得不一样，人就没法靠位置记东西。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase, openDatabase, migrate, createRepositories } from '../main/db/index'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import { layoutGraph, nodeWidth, LAYOUT, type GraphNode, type GraphLayout } from '../main/graph/layout'
import { buildGraph } from '../main/graph/index'

let checks = 0

function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

/** 两个节点的框是否有交叠（矩形相交，含边界接触不算重叠） */
function overlaps(a: GraphNode, b: GraphNode): boolean {
  const ax0 = a.x - a.width / 2
  const ax1 = a.x + a.width / 2
  const bx0 = b.x - b.width / 2
  const bx1 = b.x + b.width / 2
  const ay0 = a.y
  const ay1 = a.y + LAYOUT.nodeHeight
  const by0 = b.y
  const by1 = b.y + LAYOUT.nodeHeight
  return ax0 < bx1 && bx0 < ax1 && ay0 < by1 && by0 < ay1
}

function nodeById(layout: GraphLayout, id: string): GraphNode {
  const node = layout.nodes.find((n) => n.id === id)
  if (!node) throw new Error(`布局里没有节点 ${id}`)
  return node
}

/** 造一份固定的测试输入：两个角色，一个两层树，若干引用 */
function syntheticInput(): Parameters<typeof layoutGraph>[0] {
  return {
    roles: [
      { id: 'R1', name: '我自己', color: null },
      { id: 'R2', name: '家人', color: '#aabbcc' }
    ],
    branches: [
      { id: 'b1', roleId: 'R1', parentId: null, name: '日常', security: 'public', sort: 0 },
      { id: 'b2', roleId: 'R1', parentId: null, name: '工作', security: 'shared', sort: 1 },
      { id: 'b2a', roleId: 'R1', parentId: 'b2', name: '会议记录', security: 'shared', sort: 0 },
      { id: 'b2b', roleId: 'R1', parentId: 'b2', name: '文档', security: 'shared', sort: 1 },
      { id: 'b2a1', roleId: 'R1', parentId: 'b2a', name: '例会', security: 'shared', sort: 0 },
      { id: 'b3', roleId: 'R2', parentId: null, name: '体检', security: 'encrypted', sort: 0 }
    ],
    entryCounts: new Map([
      ['b1', 3],
      ['b2', 0],
      ['b2a', 7],
      ['b2b', 2],
      ['b2a1', 4],
      ['b3', 1]
    ]),
    encryptedBranches: new Set(['b3']),
    refs: [
      { id: 'ref1', entryId: 'E1', branchId: 'b2', note: '和这事有关', weight: 0.8 },
      { id: 'ref2', entryId: 'E1', branchId: 'b1', note: null, weight: 0.5 },
      { id: 'ref3', entryId: 'E-gone', branchId: 'b2', note: null, weight: 0.2 }
    ],
    entryHome: new Map([
      /* E-gone 故意**不在**这里：条目已删时装配层拿不到它，
       * 所以 layout 只看得到"有一条引用指向不存在的条目" */
      ['E1', 'b1']
    ]),
    entryTitles: new Map([['E1', '给妈妈买药']]),
    locked: false
  }
}

async function main(): Promise<void> {
  /* ══════════════════════════════════════════════════════
   * A. 纯布局：确定、不重叠、父子关系正确
   * ══════════════════════════════════════════════════════ */
  {
    const a = layoutGraph(syntheticInput())
    const b = layoutGraph(syntheticInput())

    /* ① 确定性 */
    equal(a, b, '① 同一份输入两次布局结果必须完全一致')
    assert(a.nodes.length > 0, '① 布局不能是空的')

    const finite = a.nodes.every(
      (n) => Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.width)
    )
    assert(finite, '① 所有坐标必须是有限数（不能出现 NaN / Infinity）')

    /* ② 角色并排：树顶对齐在同一行，横向互不侵入。
     * 竖着堆会变成一条又长又窄的链，看图的人会以为上一行末尾和下一行开头是连着的。
     * 这条放在"两点不重叠"之前：角色插进对方那一列时，先报"角色没排开"比
     * 报"某两个节点叠了"更好定位。 */
    const roleA = nodeById(a, 'R1')
    const roleB = nodeById(a, 'R2')
    equal(roleA.y, 0, '② 第一个角色的树顶在 y=0')
    equal(roleB.y, 0, '② 第二个角色的树顶也在 y=0（并排，不是上下堆）')
    assert(roleA.x < roleB.x, `② 角色按顺序从左到右排：R1 ${roleA.x} 应在 R2 ${roleB.x} 左边`)

    const r1Ids = new Set(['b1', 'b2', 'b2a', 'b2b', 'b2a1'])
    const r1Right = Math.max(
      ...a.nodes.filter((n) => r1Ids.has(n.id)).map((n) => n.x + n.width / 2)
    )
    const r2Left = Math.min(
      ...a.nodes
        .filter((n) => n.kind === 'branch' && !r1Ids.has(n.id))
        .map((n) => n.x - n.width / 2)
    )
    assert(
      r1Right < r2Left,
      `② 两个角色的树不能横向混在一起：R1 右边缘 ${r1Right} 应小于 R2 左边缘 ${r2Left}`
    )

    /* ② 两两不重叠 */
    const collisions: string[] = []
    for (let i = 0; i < a.nodes.length; i += 1) {
      for (let j = i + 1; j < a.nodes.length; j += 1) {
        const left = a.nodes[i]!
        const right = a.nodes[j]!
        if (overlaps(left, right)) collisions.push(`${left.label}×${right.label}`)
      }
    }
    equal(collisions, [], `② 节点不能重叠（共 ${a.nodes.length} 个节点）`)

    /* ② 全部在 bounds 内 */
    const outside = a.nodes.filter(
      (n) =>
        n.x - n.width / 2 < a.bounds.minX - 0.001 ||
        n.x + n.width / 2 > a.bounds.maxX + 0.001 ||
        n.y < a.bounds.minY - 0.001 ||
        n.y + LAYOUT.nodeHeight > a.bounds.maxY + 0.001
    )
    equal(
      outside.map((n) => n.label),
      [],
      '② 所有节点必须落在 bounds 里（否则 SVG viewBox 会裁掉）'
    )

    /* ③ 层深：子节点比父节点低一层 */
    const treeEdges = a.edges.filter((e) => e.kind === 'tree')
    equal(treeEdges.length, 3, '③ 三个有父节点的分支 → 三条父子连线')
    for (const edge of treeEdges) {
      const parent = nodeById(a, edge.from)
      const child = nodeById(a, edge.to)
      equal(child.depth, parent.depth + 1, `③ ${child.label} 的层深必须是父节点 + 1`)
      equal(
        child.y - parent.y,
        LAYOUT.nodeHeight + LAYOUT.gapY,
        `③ ${child.label} 与父节点的垂直间距必须是一层`
      )
    }

    /* ③ 父节点居中于子节点整体之上 */
    for (const parentId of ['b2']) {
      const parent = nodeById(a, parentId)
      const kids = treeEdges
        .filter((e) => e.from === parentId)
        .map((e) => nodeById(a, e.to))
      assert(kids.length >= 2, '③ 这个父节点应该有两个子节点，否则测不出"居中"')
      const left = Math.min(...kids.map((k) => k.x - k.width / 2))
      const right = Math.max(...kids.map((k) => k.x + k.width / 2))
      assert(
        Math.abs(parent.x - (left + right) / 2) < 0.001,
        `③ 父节点必须居中于子节点整体：父 ${parent.x}，子整体中心 ${(left + right) / 2}`
      )
      assert(
        kids[0]!.x < kids[1]!.x,
        '③ 兄弟顺序按 sort：会议记录(0) 必须排在 文档(1) 左边'
      )
    }

    /* ③ 角色在最上层 */
    equal(nodeById(a, 'R1').depth, 0, '③ 角色节点是第 0 层')
    equal(nodeById(a, 'b1').depth, 1, '③ 根分支是第 1 层')
    equal(nodeById(a, 'b2a').depth, 2, '③ 子分支是第 2 层')
    equal(nodeById(a, 'b2a1').depth, 3, '③ 孙分支是第 3 层（三层树要能画）')

    /* ④ 引用连线 */
    const refEdges = a.edges.filter((e) => e.kind === 'ref')
    /* 自己连自己的线不参与计数：这样「画了自环」和「漏画/多画跨分支线」
     * 是两个独立的错法，各自有断言守，不会互相掩埋 */
    const crossRefs = refEdges.filter((e) => e.from !== e.to)
    equal(crossRefs.length, 1, '④ 只有 ref1 能画出来（ref3 指向已删条目）')
    const ref1 = crossRefs[0]!
    equal(ref1.from, 'b1', '④ 引用从条目所在分支（日常）出发')
    equal(ref1.to, 'b2', '④ 引用连到挂载的分支（工作）')
    equal(ref1.weight, 0.8, '④ 连线带权重')
    equal(ref1.note, '和这事有关', '④ 连线带备注')
    equal(ref1.entryTitle, '给妈妈买药', '④ 连线带条目标题（悬停显示）')

    /* ⑤ 自引用 / 已删条目 */
    equal(a.skippedRefs, 1, '⑤ 只有指向已删条目的那条算跳过（自引用不算）')
    assert(
      !a.edges.some((e) => e.from === e.to),
      '⑤ 不允许画自己连自己的线'
    )

    /* ⑥ 加密分支标锁，明文分支不标 */
    equal(nodeById(a, 'b3').locked, true, '⑥ 加密分支节点要标锁')
    equal(nodeById(a, 'b1').locked, false, '⑥ 明文分支节点不标锁')
    equal(nodeById(a, 'b3').security, 'encrypted', '⑥ 加密分支带上密级（渲染按它上色）')

    /* 角色色：分支节点继承所属角色的名字和自定义色，否则子分支和左栏颜色不一致 */
    equal(nodeById(a, 'b1').roleName, '我自己', '⑥ 分支节点带上所属角色名（渲染层按它算色）')
    equal(nodeById(a, 'b1').color, null, '⑥ 角色没设自定义色 → null，交给渲染层 hash')
    equal(nodeById(a, 'b3').color, '#aabbcc', '⑥ 分支节点继承角色的自定义色')

    /* 条目数汇总到角色 */
    equal(nodeById(a, 'R1').entryCount, 16, '⑥ 角色节点条目数 = 其分支之和 (3+0+7+2+4)')
    equal(nodeById(a, 'b2a').entryCount, 7, '⑥ 分支节点显示自己的条目数')

    /* 结构完整性：每个分支节点都有归属角色，每条连线两端都存在 */
    const ids = new Set(a.nodes.map((n) => n.id))
    for (const node of a.nodes) {
      assert(ids.has(node.roleId), `⑥ 节点 ${node.label} 的 roleId 必须在图里`)
    }
    for (const edge of a.edges) {
      assert(ids.has(edge.from), `⑥ 连线起点 ${edge.from} 必须存在`)
      assert(ids.has(edge.to), `⑥ 连线终点 ${edge.to} 必须存在`)
    }
  }

  /* ══════════════════════════════════════════════════════
   * B. 空库 / 只有角色 / 名叫得很长的边界
   * ══════════════════════════════════════════════════════ */
  {
    const empty = layoutGraph({
      roles: [],
      branches: [],
      entryCounts: new Map(),
      encryptedBranches: new Set(),
      refs: [],
      entryHome: new Map(),
      entryTitles: new Map(),
      locked: false
    })
    equal(empty.nodes, [], '空库 → 没有节点')
    equal(empty.edges, [], '空库 → 没有连线')
    equal(empty.bounds, { minX: 0, minY: 0, maxX: 0, maxY: 0 }, '空库 → bounds 全 0，不是 Infinity')

    const roleOnly = layoutGraph({
      roles: [{ id: 'R', name: '空角色', color: null }],
      branches: [],
      entryCounts: new Map(),
      encryptedBranches: new Set(),
      refs: [],
      entryHome: new Map(),
      entryTitles: new Map(),
      locked: false
    })
    equal(roleOnly.nodes.length, 1, '只有角色时仍要画出角色节点（用户能看到自己建过什么）')
    equal(roleOnly.nodes[0]!.entryCount, 0, '空角色条目数为 0')

    /* 宽度：中文按两格算，且夹在 [72, 220] 里 */
    equal(nodeWidth(''), 72, '极短名字取下限 72')
    equal(nodeWidth('日'), 72, '单字仍取下限 72')
    equal(nodeWidth('一二三四五六七八'), 134, '八个中文字 = 16 格 → 22+112=134')
    assert(nodeWidth('x'.repeat(200)) === 220, '超长名字必须夹在上限 220（否则会画出画布）')
    assert(
      nodeWidth('日常记录') > nodeWidth('日常'),
      `多两个字必须更宽（${nodeWidth('日常记录')} vs ${nodeWidth('日常')}）`
    )
  }

  /* ══════════════════════════════════════════════════════
   * C. 接真实仓储：条目数走 COUNT、锁定时的表现
   * ══════════════════════════════════════════════════════ */
  {
    const dir = mkdtempSync(join(tmpdir(), 'second-brain-s12-'))
    const dbPath = join(dir, 'second-brain.db')

    let vault: Vault | null = null
    const app = openAppDatabase(dbPath, { crypto: lazyEntryCrypto(() => vault) })
    const { roles, branches, entries, refs } = app.repos

    /* ⑦ 先测 200 上限：一个分支塞 205 条，另外 3 条删掉 */
    const role = roles.create({ name: '我自己' })
    const big = branches.create({ roleId: role.id, name: '流水账' })
    for (let i = 0; i < 205; i += 1) {
      entries.create({
        primaryBranchId: big.id,
        title: `第 ${i} 条`,
        bodyMd: '',
        security: 'public',
        roleIds: [role.id]
      })
    }
    /* 删掉的条目不能算进图上那个数字 */
    for (let i = 0; i < 3; i += 1) {
      const doomed = entries.create({
        primaryBranchId: big.id,
        title: `要删的 ${i}`,
        bodyMd: '',
        security: 'public',
        roleIds: [role.id]
      })
      entries.softDelete(doomed.id)
    }

    const bigCount = entries.countByBranch(big.id)
    equal(bigCount, 205, '⑦ countByBranch 必须数出 205 条（软删的 3 条不算）')
    equal(
      entries.listByBranch(big.id).length,
      200,
      '⑦ 对照：listByBranch 默认上限就是 200（所以图上不能用它的 length）'
    )

    const dense = buildGraph({ repos: app.repos, vaultLocked: false })
    equal(nodeById(dense.layout, big.id).entryCount, 205, '⑦ 图上的条目数必须是 205，不是 200')

    /* 加密分支 + 引用 */
    vault = new Vault(new VaultStore(join(dir, 'vault')), app.db)
    await vault.initialize('关系图测试主密码')

    const secret = branches.create({
      roleId: role.id,
      name: '体检',
      securityOverride: 'encrypted'
    })
    const plain = branches.create({ roleId: role.id, name: '日常' })

    const secretEntry = entries.create({
      primaryBranchId: secret.id,
      title: '体检报告',
      bodyMd: '一切正常',
      security: 'encrypted',
      roleIds: [role.id]
    })
    assert(!secretEntry.locked, '前置：解锁状态下加密分支的条目应当读得出来')
    equal(secretEntry.title, '体检报告', '前置：解锁状态下能读到真实标题')

    refs.add({ entryId: secretEntry.id, branchId: plain.id, note: '从日常也能看到', weightManual: 0.6 })

    /* 解锁状态 */
    const unlocked = buildGraph({ repos: app.repos, vaultLocked: false })
    const unlockedRef = unlocked.layout.edges.filter((e) => e.kind === 'ref')
    equal(unlockedRef.length, 1, '引用连线在解锁时应当画出来')
    equal(unlockedRef[0]!.from, secret.id, '引用从条目所在分支（体检）出发')
    equal(unlockedRef[0]!.to, plain.id, '引用连到挂载分支（日常）')
    equal(unlockedRef[0]!.entryTitle, '体检报告', '解锁时连线带真实标题')
    equal(nodeById(unlocked.layout, secret.id).locked, true, '加密分支节点始终标锁（和是否解锁无关）')
    equal(unlocked.lockedBranches, 0, '解锁时没有"标题读不出来"的分支')

    /* 锁定状态 */
    vault.lock()
    assert(!vault.unlocked, '前置：lock() 之后必须处于锁定状态')

    const locked = buildGraph({ repos: app.repos, vaultLocked: true })

    /* 先验"结构没丢"：节点数和分支名都在。
     * 放在连线之前，是因为把加密分支整块藏掉的 bug 会连带让连线消失，
     * 那样就分不清"结构丢了"和"线没画"这两种错。 */
    equal(
      locked.layout.nodes.length,
      unlocked.layout.nodes.length,
      '⑥ 锁定时图的结构不能少节点（分支名/父子关系都是明文）'
    )
    equal(
      nodeById(locked.layout, secret.id).label,
      '体检',
      '⑥ 锁定时分支名照常显示（D31 只加密条目内容）'
    )

    const lockedRef = locked.layout.edges.filter((e) => e.kind === 'ref')
    equal(lockedRef.length, 1, '⑥ 锁定时引用连线**照样**画出来（引用表是明文）')
    equal(lockedRef[0]!.entryTitle, null, '⑥ 锁定时标题是 null，不能塞「已加密」占位串')
    equal(lockedRef[0]!.from, secret.id, '⑥ 锁定时起点分支仍然对（primary_branch_id 是明文列）')
    assert(locked.lockedBranches >= 1, '⑥ 必须报告有几个加密分支的标题读不出来')
    assert(/加密/.test(locked.message), `⑥ 锁定时消息要说明标题已加密：${locked.message}`)
    assert(/解锁/.test(locked.message), `⑥ 消息要告诉用户怎么才能看到：${locked.message}`)

    /* ⑧ 顺序必须稳定：sort 和创建时间都相同时按 id 兜底
     *
     * 不冻结时钟就测不出来：三个角色在同一毫秒里建出来是常态（脚本、AI 建议树），
     * 只按 (sort, created_at) 排的话顺序由 SQLite 行序决定，
     * 同一个库每次打开排列都可能不一样——图上的位置也就不一样了。 */
    {
      const dir3 = mkdtempSync(join(tmpdir(), 'second-brain-s12-order-'))
      const db3 = openDatabase(join(dir3, 'order.db'))
      try {
        migrate(db3)
        const fixed = 1_700_000_000_000
        const repos3 = createRepositories(db3, { now: () => fixed })

        const made = ['甲', '乙', '丙', '丁'].map((name) => repos3.roles.create({ name }))

        /* 一是"新建的排在最后"：不传 sort 时不能用同一个 0 兜底，
         * 否则用户按顺序建的角色显示成随机排列 */
        equal(
          repos3.roles.list().map((r) => r.name),
          ['甲', '乙', '丙', '丁'],
          '⑧ 不传 sort → 角色按创建顺序排（新建的排最后）'
        )

        /* 二是"撞在一起时也要稳定"：显式给同一个 sort（存量数据就是这样，
         * 全是 0），创建时间又一样，顺序只能靠 id 兜底，不能靠行序。
         * 个数要够多：只放 3 个的话"行序恰好等于 id 序"有 1/6 的概率，
         * 断言就成了抽奖（第一次写这条时就被抽中过一次）。 */
        const tiedNames = Array.from({ length: 10 }, (_, i) => `并${i}`)
        const tied = tiedNames.map((name) => repos3.roles.create({ name, sort: 0 }))
        const tiedIds = repos3.roles
          .list()
          .filter((r) => tied.some((t) => t.id === r.id))
          .map((r) => r.id)
        equal(tiedIds.length, 10, '前置：10 个同 sort 的角色都要在')
        equal(
          tiedIds,
          [...tiedIds].sort(),
          '⑧ sort 和创建时间都相同 → 角色顺序必须按 id 兜底（稳定）'
        )

        /* 分支同理：同一角色下连建四个分支 */
        for (const name of ['a', 'b', 'c', 'd']) {
          repos3.branches.create({ roleId: made[0]!.id, name })
        }
        equal(
          repos3.branches.listByRole(made[0]!.id).map((b) => b.name),
          ['a', 'b', 'c', 'd'],
          '⑧ 不传 sort → 同级分支按创建顺序排'
        )

        const tiedBranches = Array.from({ length: 10 }, (_, i) => `t${i}`).map((name) =>
          repos3.branches.create({ roleId: made[0]!.id, name, sort: 0 })
        )
        const tiedBranchIds = repos3.branches
          .listByRole(made[0]!.id)
          .filter((b) => tiedBranches.some((t) => t.id === b.id))
          .map((b) => b.id)
        equal(tiedBranchIds.length, 10, '前置：10 个同 sort 的分支都要在')
        equal(
          tiedBranchIds,
          [...tiedBranchIds].sort(),
          '⑧ sort 和创建时间都相同 → 分支顺序也必须按 id 兜底'
        )

        /* 子分支的 sort 只在同一个父节点内递增，不能和兄弟层互相干扰 */
        const first = repos3.branches.listByRole(made[0]!.id)[0]!
        repos3.branches.create({ roleId: made[0]!.id, parentId: first.id, name: 'a-1' })
        repos3.branches.create({ roleId: made[0]!.id, parentId: first.id, name: 'a-2' })
        const kids = repos3.branches
          .listByRole(made[0]!.id)
          .filter((b) => b.parentId === first.id)
        equal(kids.map((b) => b.name), ['a-1', 'a-2'], '⑧ 子分支的顺序在父节点内部递增')
        /* 第一个子分支必须是 0：sort 取的是**同级**最大值，
         * 取全表最大值的话这里会从 4 开始（图上看不出差别，但这个语义错了一直没人发现） */
        equal(
          kids.map((b) => b.sort),
          [0, 1],
          '⑧ 子分支的 sort 在父节点内从 0 开始，不跟别的层走'
        )
      } finally {
        db3.close()
        rmSync(dir3, { recursive: true, force: true })
      }
    }

    /* ⑧ 已删条目的引用 */
    entries.softDelete(secretEntry.id)
    const afterDelete = buildGraph({ repos: app.repos, vaultLocked: false })
    equal(
      afterDelete.layout.edges.filter((e) => e.kind === 'ref').length,
      0,
      '⑧ 条目删掉后引用连线不再画'
    )
    equal(afterDelete.layout.skippedRefs, 1, '⑧ 但必须计入 skippedRefs，而不是悄悄消失')
    assert(/未画/.test(afterDelete.message), `⑧ 消息要说明有几条没画：${afterDelete.message}`)

    /* ⑧ 全空库的 message 也必须说人话 */    const dir2 = mkdtempSync(join(tmpdir(), 'second-brain-s12-empty-'))
    const emptyApp = openAppDatabase(join(dir2, 'second-brain.db'))
    const emptyGraph = buildGraph({ repos: emptyApp.repos, vaultLocked: false })
    assert(emptyGraph.message.length > 0, '⑧ 空库也要有说明（不能是一片空白）')
    assert(/角色/.test(emptyGraph.message), `⑧ 空库的说明要告诉用户下一步做什么：${emptyGraph.message}`)
    equal(emptyGraph.layout.nodes, [], '⑧ 空库没有节点')
    emptyApp.close()
    rmSync(dir2, { recursive: true, force: true })

    app.close()
    rmSync(dir, { recursive: true, force: true })
  }

  console.log(`\n✅ S12 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S12 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
