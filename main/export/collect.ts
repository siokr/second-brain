/**
 * 导出的“内容收集”阶段（S9）。
 *
 * 三种格式（Markdown 包 / JSON / .vault）都从同一份收集结果渲染，
 * 这样「哪些条目该导出、哪些被跳过、为什么跳过」只有一份判断——
 * 三种格式各自判断的话，迟早出现「MD 里漏了但 JSON 里有」这种不一致。
 *
 * ## 加密分支在锁定时怎么办（D51 修订了 S9 的「写明 N 条」）
 *
 * - **A 不导出内容**：锁定状态下加密分支的正文一律不进导出文件
 * - **C 但写明原因**：导出文件里明确写「这份导出不完整，有内容因锁定没导出，
 *   解锁后重新导出才能拿到」——**不写条数、不写是哪几条**。
 *
 * 为什么必须写明：用户会拿到一个**看起来完整但实际残缺**的导出文件，
 * 导出往往是「换机器 / 备份 / 交给 AI」的场景，拿到残缺文件却以为完整，
 * 后果比直接拒绝更糟。
 *
 * 为什么不写条数：D51 定锁定态不暴露 `encrypted`/`strict` 内容的可推算数量，
 * 「一条」和「多条」的提示必须长得一模一样，否则导出文件本身成了计数探针。
 * 收集阶段仍会算一个总数 `skippedCount`，但那是给 `.vault` 包内摘要用的
 * 唯一例外（见下），**明文渲染与 IPC 一律不得读取**。
 *
 * 为什么不能导出密文（方案 B）：`sbenc:v1:…` 只有在装有本应用 + 同一把
 * 主密码的机器上才能解开，导出的文件在别处就是个乱码块。
 * 而且它会诱使别人以为「拿到数据了」。
 */
import type { Role, Branch, SecurityLevel } from '../../shared/domain'
import { SECURITY_RANK, isEntryUnavailable, isSensitiveLevel } from '../../shared/domain'
import type { Repositories } from '../repos'

export interface ExportEntry {
  id: string
  branchId: string
  branchPath: string
  roleName: string
  title: string
  bodyMd: string
  fields: Record<string, unknown>
  templateName: string | null
  security: SecurityLevel
  createdAt: number
  updatedAt: number
}

export interface ExportBranchSummary {
  id: string
  path: string
  roleName: string
  security: SecurityLevel
  /** 该分支导出了多少条 */
  entryCount: number
  /** 该分支有内容没导出（锁定或损坏）。只说有没有，不报条数——D51 */
  hasSkipped: boolean
}

export interface ExportBundle {
  /** 导出时刻 */
  at: number
  /** 应用版本 / schema，JSON 格式用它 */
  appVersion: string
  roles: { id: string; name: string }[]
  branches: ExportBranchSummary[]
  entries: ExportEntry[]
  /**
   * 被跳过的条目总数。**只允许 `.vault` 包内摘要读取**（D51 明写的例外：
   * 加密包内部数量保留）。明文 Markdown / JSON 与 IPC 返回一律只看
   * `hasSkipped` / `complete`，不得把这个数写出去。
   */
  skippedCount: number
  /** 是否处于锁定状态（决定要不要在文件顶部写「有不完整内容」） */
  vaultLocked: boolean
  /** 用户选择的导出范围描述，写进文件头 */
  scopeLabel: string
}

export interface CollectOptions {
  repos: Repositories
  /**
   * 保险库当前是否**锁定**。这是对现状的描述，不是请求——
   * 传 false 也不等于要求导出加密内容；加密条目本身读不出来时
   * （listByBranch 返回 locked），一样会被跳过。
   *
   * 用一个明确表示「锁定」的字段而不是 unlocked，是为了让调用方
   * 不容易把「我希望完整导出」误写成「库是解锁的」。
   */
  vaultLocked: boolean
  /** 导出范围：全部 / 某个角色 / 某个分支 / 某个密级及以上 */
  scope:
    | { kind: 'all' }
    | { kind: 'role'; roleId: string }
    | { kind: 'branch'; branchId: string }
    | { kind: 'minSecurity'; level: SecurityLevel }
  appVersion: string
  /** 单次导出条数上限，防止用户误点导出整个巨大的库把内存打满 */
  limit?: number
  /** 手机只读快照要求完整分页，且在仓储层就排除敏感内容。 */
  publicSnapshot?: boolean
}

/** 分支 id 的可读路径：`角色 / 父 / 子` */
function buildBranchPaths(branches: Branch[], roles: Role[]): Map<string, string> {
  const byId = new Map(branches.map((b) => [b.id, b]))
  const roleName = new Map(roles.map((r) => [r.id, r.name]))
  const cache = new Map<string, string>()

  const pathOf = (branch: Branch): string => {
    const cached = cache.get(branch.id)
    if (cached) return cached
    const parent = branch.parentId ? byId.get(branch.parentId) : undefined
    const prefix = parent ? pathOf(parent) : (roleName.get(branch.roleId) ?? '未命名角色')
    const path = `${prefix} / ${branch.name}`
    cache.set(branch.id, path)
    return path
  }

  for (const branch of branches) pathOf(branch)
  return cache
}

/**
 * 收集要导出的内容。
 *
 * 返回的是**纯数据**，不含任何格式化——三种格式的渲染各自负责。
 */
export function collectExport(options: CollectOptions): ExportBundle {
  const { repos, scope, appVersion } = options
  const vaultLocked = options.vaultLocked
  const snapshot = options.publicSnapshot === true
  if (snapshot && !vaultLocked) throw new Error('只读快照必须使用锁定态可见范围。')
  const limit = snapshot ? Infinity : options.limit ?? 5000

  const roles = repos.roles.list()
  const allBranches = roles.flatMap((role) => repos.branches.listByRole(role.id))
  const branchPaths = buildBranchPaths(allBranches, roles)
  const templates = repos.templates.list()
  const templateName = new Map(templates.map((t) => [t.id, t.name]))

  /* 范围筛选：先定出该导出的分支集合 */
  const includedBranches = allBranches.filter((branch) => {
    switch (scope.kind) {
      case 'all':
        return true
      case 'role':
        return branch.roleId === scope.roleId
      case 'branch':
        /* 选一个分支时包含它的整棵子树——只导父不带子会让文件看起来不完整 */
        return branch.id === scope.branchId || isDescendant(branch, scope.branchId, allBranches)
      case 'minSecurity':
        return SECURITY_RANK[branch.security] >= SECURITY_RANK[scope.level]
    }
  })

  const scopeLabel = describeScope(scope, roles)

  const entries: ExportEntry[] = []
  let skippedCount = 0
  const branchSummaries: ExportBranchSummary[] = []

  for (const branch of includedBranches) {
    const sensitive = isSensitiveLevel(branch.security)
    const path = branchPaths.get(branch.id) ?? branch.name
    const roleName = roles.find((r) => r.id === branch.roleId)?.name ?? '未命名角色'

    /* 锁定 + 加密分支 → 一条内容都不取。
     *
     * 从前这里会逐条 push 到 `skipped[]` 并在文件里写「N 条未导出」，
     * D51 之后逐条记录、条数、条目 id 都属于可推算的敏感数量，一律不许落进输出。
     *
     * 这里仍然数一次条数，是 D51 明写的**唯一例外**：
     * - `.vault` 包内摘要的 `counts.skipped` 要精确（加密包内部数量保留）；
     * - 顺手用它判断「这个分支到底有没有内容」，避免给空分支发假的缺失提示。
     * 这个数字只活在主进程与加密包内部，不进明文 Markdown / JSON / IPC。 */
    if (sensitive && vaultLocked) {
      const hidden = repos.entries.countByBranch(branch.id)
      branchSummaries.push({
        id: branch.id,
        path,
        roleName,
        security: branch.security,
        entryCount: 0,
        hasSkipped: hidden > 0
      })
      skippedCount += hidden
      continue
    }

    const hidden = snapshot
      ? repos.entries.countByBranch(branch.id) - repos.entries.countByBranch(branch.id, true)
      : 0
    skippedCount += hidden
    let count = 0
    let hasSkipped = hidden > 0

    for (const entry of exportEntries(repos, branch.id, snapshot)) {
      if (entry.primaryBranchId !== branch.id) continue
      /* 已解锁但读不出来 = 内容损坏，与「锁定」是两回事；
       * 但对外同样只说「有不完整内容」，不报条数。 */
      if (isEntryUnavailable(entry, vaultLocked)) {
        hasSkipped = true
        skippedCount += 1
        continue
      }
      if (entries.length >= limit) break

      entries.push({
        id: entry.id,
        branchId: branch.id,
        branchPath: path,
        roleName,
        title: entry.title,
        bodyMd: entry.bodyMd,
        fields: entry.fields,
        templateName: entry.templateId ? (templateName.get(entry.templateId) ?? null) : null,
        security: entry.security,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt
      })
      count += 1
    }

    branchSummaries.push({
      id: branch.id,
      path,
      roleName,
      security: branch.security,
      entryCount: count,
      hasSkipped
    })
  }

  return {
    at: Date.now(),
    appVersion,
    roles: roles.map((r) => ({ id: r.id, name: r.name })),
    branches: branchSummaries,
    entries,
    skippedCount,
    vaultLocked,
    scopeLabel
  }
}

function* exportEntries(repos: Repositories, id: string, snapshot: boolean) {
  const limit = 1000
  for (let offset = 0; ; offset += limit) {
    const page = repos.entries.listByBranch(id, { limit, offset, visibleOnly: snapshot })
    yield* page
    if (!snapshot || page.length < limit) return
  }
}

function isDescendant(branch: Branch, ancestorId: string, all: Branch[]): boolean {
  let current: Branch | undefined = branch
  while (current?.parentId) {
    if (current.parentId === ancestorId) return true
    current = all.find((b) => b.id === current!.parentId)
  }
  return false
}

function describeScope(scope: CollectOptions['scope'], roles: Role[]): string {
  switch (scope.kind) {
    case 'all':
      return '全部内容'
    case 'role':
      return `角色：${roles.find((r) => r.id === scope.roleId)?.name ?? scope.roleId}`
    case 'branch':
      return '某个分支及其子分支'
    case 'minSecurity':
      return `密级 ≥ ${scope.level}`
  }
}
