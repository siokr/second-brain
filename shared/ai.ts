/**
 * AI 提取与配置的共享类型（S6）。
 * 结论依据：D13（云端为主、敏感分支降级）、D30（DeepSeek 默认、safeStorage 存 key）。
 */
import type { FieldValue, SecurityLevel, TemplateField } from './domain'

export type AiProvider = 'deepseek' | 'openai'

export interface AiConfig {
  provider: AiProvider
  baseUrl: string
  model: string
}

/** 设置面板里展示的状态：不返回 key 本身，只说"配没配" */
export interface AiStatus extends AiConfig {
  keyConfigured: boolean
  /** safeStorage 是否可用；不可用时拒绝保存 key */
  encryptionAvailable: boolean
}

export interface SaveAiConfigPayload extends AiConfig {
  /** 留空表示不改已有 key */
  apiKey?: string
}

/** AI 解析出来的「草稿」：已经对齐到库里的 id，用户可在表里改 */
export interface AiProposalDraft {
  title: string
  bodyMd: string
  summary: string
  security: SecurityLevel
  roleIds: string[]
  /** 目标分支：要么已有分支 id，要么新建 */
  branchId: string | null
  newBranchName: string | null
  newBranchParentId: string | null
  /** 模板：要么已有 id，要么新建（带字段定义），要么无 */
  templateId: string | null
  newTemplate: { name: string; fields: TemplateField[] } | null
  fields: Record<string, FieldValue>
}

export interface ExtractPayload {
  text: string
  roleId: string
  /** 当前选中的分支；为空表示还没选 */
  branchId: string | null
}

/** 提取结果：要么有草稿，要么被敏感分支拦下 */
export type ExtractResult =
  | { ok: true; draft: AiProposalDraft }
  | { ok: false; reason: string }

export interface ApplyPayload {
  draft: AiProposalDraft
  roleId: string
}
