/**
 * JSON 渲染（S9）：含 schema 版本，供程序读。
 *
 * ## 与 Markdown 的差别
 *
 * Markdown 给人/AI 读，正文优先；JSON 给程序读，**结构优先且无损**。
 * 所以这里保留 id、时间戳、密级、模板名等 Markdown 里会被裁掉的信息。
 *
 * ## `skipped` 必须是一等字段，不是注释
 *
 * 程序读 JSON 时不会去看文件末尾的一句话。所以「哪些没导出、为什么」
 * 必须是顶层字段，程序可以据此判断「这份数据完整吗」。
 * 如果只是塞进 `meta.note` 字符串里，任何调用方都会漏掉。
 */
import type { ExportBundle } from './collect'

/** 导出格式的 schema 版本。加字段时递增；读的一方据此判断能不能解析 */
export const EXPORT_SCHEMA_VERSION = 1

export interface ExportJson {
  schemaVersion: number
  generator: { app: 'second-brain'; version: string }
  exportedAt: number
  scope: string
  /** 完整性：false 表示有内容没导出，调用方必须检查 */
  complete: boolean
  counts: {
    entries: number
    skippedLocked: number
    skippedUnreadable: number
    branches: number
  }
  vaultLocked: boolean
  roles: { id: string; name: string }[]
  branches: {
    id: string
    path: string
    roleName: string
    security: string
    entryCount: number
    skippedCount: number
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
  /** 未导出的条目。完整时应为空数组，不是缺字段 */
  skipped: { entryId: string; branchId: string; branchName: string; reason: string }[]
}

export function buildExportJson(bundle: ExportBundle): ExportJson {
  const skippedLocked = bundle.skipped.filter((s) => s.reason === 'locked').length
  const skippedUnreadable = bundle.skipped.filter((s) => s.reason === 'unreadable').length

  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    generator: { app: 'second-brain', version: bundle.appVersion },
    exportedAt: bundle.at,
    scope: bundle.scopeLabel,
    /* complete 是给程序用的布尔值：不看 skipped 的调用方也能一眼知道
     * 「这份数据能不能当全量用」。 */
    complete: bundle.skipped.length === 0,
    counts: {
      entries: bundle.entries.length,
      skippedLocked,
      skippedUnreadable,
      branches: bundle.branches.length
    },
    vaultLocked: bundle.vaultLocked,
    roles: bundle.roles,
    branches: bundle.branches.map((b) => ({
      id: b.id,
      path: b.path,
      roleName: b.roleName,
      security: b.security,
      entryCount: b.entryCount,
      skippedCount: b.skippedCount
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
    })),
    skipped: bundle.skipped.map((s) => ({
      entryId: s.entryId,
      branchId: s.branchId,
      branchName: s.branchName,
      reason: s.reason
    }))
  }
}

export function renderJson(bundle: ExportBundle): string {
  return `${JSON.stringify(buildExportJson(bundle), null, 2)}\n`
}
