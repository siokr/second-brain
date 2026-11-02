/**
 * 批量导入的共享类型（S7）。
 *
 * 决策：
 * - 格式：txt / md / markdown / json（文本类）、png / jpg / jpeg（图片类）
 * - 图片默认不解析，按文件名起标题、文件作为附件挂到条目上（D19）
 * - 断点续传按文件：任务状态落 <userData>/import-job.json
 */
import type { AiProposalDraft } from './ai'

export type ImportKind = 'text' | 'image'

export type ImportStatus = 'pending' | 'processing' | 'ready' | 'failed' | 'imported'

export interface ImportItem {
  id: string
  /** 绝对路径 */
  path: string
  name: string
  kind: ImportKind
  status: ImportStatus
  error?: string | null
  draft?: AiProposalDraft | null
  /** 用户是否勾选确认（默认全选） */
  selected: boolean
}

export interface ImportJob {
  id: string
  createdAt: number
  roleId: string
  branchId: string | null
  items: ImportItem[]
}

export interface PrepareImportPayload {
  paths: string[]
  roleId: string
  branchId: string | null
}

export interface ProcessImportPayload {
  jobId: string
  itemId: string
}

export interface ConfirmImportPayload {
  jobId: string
  itemIds: string[]
}

export interface ConfirmImportResult {
  created: number
  failed: { name: string; error: string }[]
  job: ImportJob
}
