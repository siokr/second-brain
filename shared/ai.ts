/**
 * AI 提取与配置的共享类型（S6）。
 * 结论依据：D13（云端为主、敏感分支降级）、D30（DeepSeek 默认、safeStorage 存 key）。
 */
import type { FieldValue, SecurityLevel, TemplateField } from './domain'

export const DEEPSEEK_FLASH = 'deepseek-flash'
export const DEEPSEEK_BASE = 'https://api.deepseek.com'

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

/* ── 建议分支树（S13）────────────────────────────────────
 * AI 只出草稿；用户在界面上改完、点确认，才走 `tree:apply` 入库。
 */

export interface ProposedBranchNode {
  name: string
  children: ProposedBranchNode[]
}

export interface TreeTemplateView {
  id: string
  label: string
  tree: ProposedBranchNode[]
}

export interface SuggestTreePayload {
  roleId: string
  /** 用户补的一句话描述；可以为空 */
  hint?: string
}

export type SuggestTreeResult =
  | {
      ok: true
      tree: ProposedBranchNode[]
      /** 'template' = AI 用不了，给的是起步模板 */
      source: 'ai' | 'template'
      /** 被截断/丢掉的东西，界面上要显示 */
      notes: string[]
    }
  | {
      ok: false
      /** NO_KEY = 没配 key（该去设置），FAILED = 调了但失败（可重试） */
      code: 'NO_KEY' | 'FAILED'
      reason: string
      /** AI 用不了时可以直接选的起步模板 */
      templates: TreeTemplateView[]
    }

export interface ApplyTreePayload {
  roleId: string
  tree: ProposedBranchNode[]
}

export interface ApplyTreeResult {
  ok: true
  /** 建好的分支数（含子分支） */
  created: number
  /** 第一个建好的分支 id：界面建完直接跳过去 */
  firstBranchId: string | null
}

export type AiConnectionCode = 'ok' | 'unsupported' | 'missing' | 'unreadable' | 'auth' | 'forbidden'
  | 'model' | 'network' | 'timeout' | 'rate' | 'service' | 'invalid' | 'busy' | 'stale'
