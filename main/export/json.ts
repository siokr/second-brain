/**
 * JSON 渲染（S9）：含 schema 版本，供程序读。
 *
 * ## 与 Markdown 的差别
 *
 * Markdown 给人/AI 读，正文优先；JSON 给程序读，**结构优先且无损**。
 * 所以这里保留 id、时间戳、密级、模板名等 Markdown 里会被裁掉的信息。
 *
 * ## 完整性必须是一等字段，但不是「跳过了几条」
 *
 * 程序读 JSON 时不会去看文件末尾的一句话。所以 `complete` / `hasSkipped`
 * 必须是顶层字段，调用方一眼能判断「这份数据完整吗」。
 *
 * 但 D51 之后**不再输出逐条跳过记录**：`skipped[].entryId`、`skippedLocked`、
 * `skippedUnreadable` 都能用来推算锁定内容规模，明文包内部也一样不许有。
 * 因此从 schemaVersion 1 起不兼容：2 版把三个计数字段换成 `hasSkipped` 布尔，
 * 并删掉 `skipped` 数组。读的一方按 `schemaVersion` 分流，不会静默读错。
 */
import type { ExportBundle } from './collect'

/**
 * 导出格式的 schema 版本。加字段时递增；读的一方据此判断能不能解析。
 *
 * 2：按 D51 去掉 `counts.skippedLocked` / `counts.skippedUnreadable` 与
 *    `skipped[]`，改用 `counts.hasSkipped` 布尔（不报条数、不含条目 id）。
 */
export const EXPORT_SCHEMA_VERSION = 2

export interface ExportJson {
  schemaVersion: number
  generator: { app: 'second-brain'; version: string }
  exportedAt: number
  scope: string
  /** 完整性：false 表示有内容没导出，调用方必须检查 */
  complete: boolean
  counts: {
    entries: number
    branches: number
    /** 有没有内容没导出。只有布尔，不给条数——D51 */
    hasSkipped: boolean
  }
  vaultLocked: boolean
  roles: { id: string; name: string }[]
  branches: {
    id: string
    path: string
    roleName: string
    security: string
    entryCount: number
    hasSkipped: boolean
  }[]
  entries: {
    id: string
    branchId: string
    branchPath: string
    roleName: string
    title: string
    bodyMd: string
    fields: Record<string, unknown>
    templateName: string | null
    security: string
    createdAt: number
    updatedAt: number
  }[]
}

export function buildExportJson(bundle: ExportBundle): ExportJson {
  /* 只看分支上的布尔。`bundle.skippedCount` 是 `.vault` 包内摘要专用的例外值，
   * 明文 JSON 一旦读它，就等于把精确条数写进了不加密的地方。 */
  const hasSkipped = bundle.branches.some((b) => b.hasSkipped)

  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    generator: { app: 'second-brain', version: bundle.appVersion },
    exportedAt: bundle.at,
    scope: bundle.scopeLabel,
    /* complete 是给程序用的布尔值：不看别处的调用方也能一眼知道
     * 「这份数据能不能当全量用」。 */
    complete: !hasSkipped,
    counts: {
      entries: bundle.entries.length,
      branches: bundle.branches.length,
      hasSkipped
    },
    vaultLocked: bundle.vaultLocked,
    roles: bundle.roles,
    branches: bundle.branches.map((b) => ({
      id: b.id,
      path: b.path,
      roleName: b.roleName,
      security: b.security,
      entryCount: b.entryCount,
      hasSkipped: b.hasSkipped
    })),
    entries: bundle.entries.map((e) => ({
      id: e.id,
      branchId: e.branchId,
      branchPath: e.branchPath,
      roleName: e.roleName,
      title: e.title,
      bodyMd: e.bodyMd,
      fields: e.fields,
      templateName: e.templateName,
      security: e.security,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt
    }))
  }
}

export function renderJson(bundle: ExportBundle): string {
  return `${JSON.stringify(buildExportJson(bundle), null, 2)}\n`
}
