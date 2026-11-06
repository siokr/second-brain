/**
 * 导出的“内容收集”阶段（S9）。
 *
 * 三种格式（Markdown 包 / JSON / .vault）都从同一份收集结果渲染，
 * 这样「哪些条目该导出、哪些被跳过、为什么跳过」只有一份判断——
 * 三种格式各自判断的话，迟早出现「MD 里漏了但 JSON 里有」这种不一致。
 *
 * ## 加密分支在锁定时怎么办（用户 2026-11-06 定：A+C 组合）
 *
 * - **A 不导出内容**：锁定状态下加密分支的正文一律不进导出文件
 * - **C 但写明原因**：导出文件里显式列出「这 N 条因保险库锁定未导出」，
 *   而不是静默跳过。
 *
 * 为什么不能静默跳过：用户会拿到一个**看起来完整但实际残缺**的导出文件，
 * 而且永远不知道缺了什么。导出往往是「换机器 / 备份 / 交给 AI」的场景，
 * 拿到残缺文件却以为完整，后果比直接拒绝更糟。
 *
 * 为什么不能导出密文（方案 B）：`sbenc:v1:…` 只有在装有本应用 + 同一把
 * 主密码的机器上才能解开，导出的文件在别处就是个乱码块。
 * 而且它会诱使别人以为「拿到数据了」。
 */
import type { Role, Branch, SecurityLevel } from '../../shared/domain'
import { isSensitiveLevel } from '../../shared/domain'
import type { Repositories } from '../repos'

/** 一条被跳过的条目，以及为什么 */
export interface SkippedEntry {
  branchId: string
  branchName: string
  entryId: string
  reason: 'locked' | 'unreadable'
}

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
  /** 该分支因锁定跳过了多少条 */
  skippedCount: number
}

export interface ExportBundle {
  /** 导出时刻 */
  at: number
  /** 应用版本 / schema，JSON 格式用它 */
  appVersion: string
  roles: { id: string; name: string }[]
  branches: ExportBranchSummary[]
  entries: ExportEntry[]
  /** 被跳过的加密内容，格式里必须显式列出来 */
  skipped: SkippedEntry[]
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
}

const SECURITY_RANK: Record<SecurityLevel, number> = {
  public: 0,
  shared: 1,
  encrypted: 2,
  strict: 3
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
  const limit = options.limit ?? 5000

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
  const skipped: SkippedEntry[] = []
  const branchSummaries: ExportBranchSummary[] = []

  for (const branch of includedBranches) {
    const sensitive = isSensitiveLevel(branch.security)
    const path = branchPaths.get(branch.id) ?? branch.name
    const roleName = roles.find((r) => r.id === branch.roleId)?.name ?? '未命名角色'

    /* 锁定 + 加密分支 → 不取内容，只记「跳过了几条」。
     * 注意这里仍然要数出条数：文件里得写「N 条未导出」，
     * 静默跳过是 A+C 方案里明确要避免的那一半。
     *
     * 锁定状态下 listByBranch 依然能读到行（内容被标成 locked），
     * 所以条数是准的——这正是 Entry.locked 这个标志位的用途。 */
    if (sensitive && vaultLocked) {
      const list = repos.entries.listByBranch(branch.id, { limit: 1000 })
      const own = list.filter((e) => e.primaryBranchId === branch.id)
      branchSummaries.push({
        id: branch.id,
        path,
        roleName,
        security: branch.security,
        entryCount: 0,
        skippedCount: own.length
      })
      for (const e of own) {
        skipped.push({
          branchId: branch.id,
          branchName: path,
          entryId: e.id,
          reason: 'locked'
        })
      }
      continue
    }

    const list = repos.entries.listByBranch(branch.id, { limit: 1000 })
    let count = 0
    let skippedCount = 0

    for (const entry of list) {
      if (entry.primaryBranchId !== branch.id) continue
      /* 已解锁但读不出来 = 内容损坏，与「锁定」是两回事，单独记 */
      if (entry.locked) {
        skipped.push({
          branchId: branch.id,
          branchName: path,
          entryId: entry.id,
          reason: 'unreadable'
        })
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
      skippedCount
    })
  }

  return {
    at: Date.now(),
    appVersion,
    roles: roles.map((r) => ({ id: r.id, name: r.name })),
    branches: branchSummaries,
    entries,
    skipped,
    vaultLocked,
    scopeLabel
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
