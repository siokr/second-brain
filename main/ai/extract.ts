/**
 * 把一段文本交给 AI，拿回一个「可编辑草稿」（D30）。
 *
 * 这一层只负责三件事：拼 prompt、解析 JSON、把模型给的名字对齐到库里的 id。
 * 真正的落库在 apply.ts，并且必须经过用户确认（AGENTS §6）。
 */
import {
  SECURITY_LEVELS,
  TEMPLATE_FIELD_TYPES,
  type Role,
  type SecurityLevel,
  type Template,
  type TemplateField,
  type FieldValue,
  type Branch
} from '../../shared/domain'
import type { AiProposalDraft } from '../../shared/ai'
import type { ChatClient, ChatMessage } from './client'

export const MAX_INPUT_CHARS = 4000

export interface BranchOption {
  id: string
  path: string[]
}

export interface ExtractContext {
  branches: BranchOption[]
  templates: Template[]
  roles: Role[]
  currentBranchId: string | null
}

/** 模型返回的原始形状；字段名用 snake_case，方便它在中文里稳定输出 */
interface RawProposal {
  title?: unknown
  body_md?: unknown
  summary?: unknown
  security?: unknown
  branch_path?: unknown
  is_new_branch?: unknown
  template_name?: unknown
  new_template?: unknown
  fields?: unknown
  role_names?: unknown
}

const SYSTEM_PROMPT = [
  '你是一个个人记忆管理系统的整理助手。用户会给你一段随手记的文字，你要把它整理成一条结构化记忆。',
  '只输出一个 JSON 对象，不要输出任何解释、不要用 markdown 代码块包裹。JSON 结构如下：',
  '{',
  '  "title": "不超过 40 字的标题",',
  '  "summary": "一句话说明这条记忆讲了什么（不超过 80 字）",',
  '  "security": "public | shared | encrypted | strict（默认 public，只有涉及隐私或秘密时才提高）",',
  '  "branch_path": ["父分支名", "子分支名"],',
  '  "is_new_branch": false,',
  '  "template_name": "已有模板名或 null",',
  '  "new_template": null,',
  '  "fields": { "字段key": 值 },',
  '  "role_names": ["gamer"]',
  '}',
  '规则：',
  '1. 优先使用「已有分支」里的路径；只有确实放不下时，才把 branch_path 的最后一段写成新分支名，并把 is_new_branch 设为 true。',
  '2. 优先使用「已有模板」；只有现有模板都不合适时，才给出 new_template（含 fields 定义，字段类型只能是 ' +
    TEMPLATE_FIELD_TYPES.join(' / ') +
    '）。',
  '3. fields 的 key 必须与所选模板的字段 key 一致；没有合适模板时给空对象。',
  '4. role_names 从「角色」列表里选，至少一个。',
  '5. 不要编造原文里没有的事实；宁可少填字段。'
].join('\n')

function describeContext(context: ExtractContext): string {
  const branches = context.branches.map((branch) => branch.path.join(' / ')).join('\n- ')
  const templates = context.templates
    .map((template) => {
      const fields = template.fields.map((field) => `${field.key}(${field.type})`).join(', ')
      return `${template.name}${fields ? `：${fields}` : ''}`
    })
    .join('\n- ')
  const roles = context.roles.map((role) => role.name).join('、')

  return [
    '已有分支（用 / 表示层级）：',
    `- ${branches || '（还没有分支）'}`,
    '',
    '已有模板：',
    `- ${templates || '（还没有模板）'}`,
    '',
    `角色：${roles}`,
    '',
    '请整理下面这段文字：'
  ].join('\n')
}

export function buildMessages(text: string, context: ExtractContext): ChatMessage[] {
  const clipped = text.slice(0, MAX_INPUT_CHARS)
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `${describeContext(context)}\n\n"""\n${clipped}\n"""` }
  ]
}

/** 从模型输出里抠出 JSON 对象（容忍 ```json 包裹与前后废话） */
export function parseJsonObject(content: string): RawProposal {
  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '')
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) throw new Error('AI 没有返回 JSON 对象')
  const parsed = JSON.parse(trimmed.slice(start, end + 1)) as RawProposal
  if (!parsed || typeof parsed !== 'object') throw new Error('AI 返回的 JSON 不是对象')
  return parsed
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asSecurity(value: unknown): SecurityLevel {
  return SECURITY_LEVELS.includes(value as SecurityLevel) ? (value as SecurityLevel) : 'public'
}

function asPath(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => asString(item)).filter((item): item is string => Boolean(item))
}

function coerceValue(field: TemplateField, raw: unknown): FieldValue {
  if (raw === null || raw === undefined) return null
  switch (field.type) {
    case 'number':
    case 'rating':
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : Number(raw) || null
    case 'boolean':
      return raw === true || raw === 'true' || raw === 1
    default:
      return typeof raw === 'string' ? raw : String(raw)
  }
}

function coerceFields(raw: unknown, template: Template | null, newTemplateFields: TemplateField[] | null): Record<string, FieldValue> {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const definitions = template?.fields ?? newTemplateFields ?? []
  if (definitions.length === 0) return {}

  const out: Record<string, FieldValue> = {}
  for (const field of definitions) {
    if (field.key in source) out[field.key] = coerceValue(field, source[field.key])
  }
  return out
}

function parseNewTemplate(raw: unknown): { name: string; fields: TemplateField[] } | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const name = asString(value.name)
  if (!name) return null
  const rawFields = Array.isArray(value.fields) ? value.fields : []
  const fields: TemplateField[] = []
  for (const item of rawFields) {
    if (!item || typeof item !== 'object') continue
    const field = item as Record<string, unknown>
    const key = asString(field.key)
    const type = asString(field.type)
    if (!key || !type || !TEMPLATE_FIELD_TYPES.includes(type as TemplateField['type'])) continue
    const definition: TemplateField = { key, type: type as TemplateField['type'] }
    const label = asString(field.label)
    if (label) definition.label = label
    if (type === 'select') {
      const options = Array.isArray(field.options)
        ? field.options.map((option) => asString(option)).filter((option): option is string => Boolean(option))
        : []
      if (options.length > 0) definition.options = options
    }
    if (type === 'rating') definition.max = 5
    fields.push(definition)
  }
  return fields.length > 0 ? { name, fields } : null
}

/** 把模型给的名字/路径对齐到库里的 id；对不上就当成"新建" */
export function normalizeProposal(raw: RawProposal, context: ExtractContext, fallbackText: string): AiProposalDraft {
  const title = asString(raw.title) ?? fallbackText.split(/\r?\n/)[0]?.slice(0, 40) ?? '未命名记忆'
  const summary = asString(raw.summary) ?? ''
  const security = asSecurity(raw.security)

  const path = asPath(raw.branch_path)
  const joined = path.join(' / ')
  const matched = context.branches.find((branch) => branch.path.join(' / ') === joined)
  const parentPath = path.slice(0, -1).join(' / ')
  const matchedParent = parentPath ? context.branches.find((branch) => branch.path.join(' / ') === parentPath) : null

  const isNew = raw.is_new_branch === true || (!matched && path.length > 0)
  const branchId = matched ? matched.id : null
  const newBranchName = isNew && path.length > 0 ? (path[path.length - 1] as string) : null
  const newBranchParentId = isNew ? (matchedParent?.id ?? context.currentBranchId) : null

  const templateName = asString(raw.template_name)
  const existingTemplate = templateName ? (context.templates.find((item) => item.name === templateName) ?? null) : null
  const newTemplate = parseNewTemplate(raw.new_template)
  const templateId = existingTemplate?.id ?? null

  const fields = coerceFields(raw.fields, existingTemplate, newTemplate?.fields ?? null)

  const roleNames = Array.isArray(raw.role_names)
    ? raw.role_names.map((item) => asString(item)).filter((item): item is string => Boolean(item))
    : []
  const roleIds = context.roles.filter((role) => roleNames.includes(role.name)).map((role) => role.id)
  if (roleIds.length === 0 && context.roles[0]) roleIds.push(context.roles[0].id)

  return {
    title,
    bodyMd: asString(raw.body_md) ?? fallbackText,
    summary,
    security,
    roleIds,
    branchId,
    newBranchName,
    newBranchParentId,
    templateId,
    newTemplate: templateId ? null : newTemplate,
    fields
  }
}

export interface ExtractOptions {
  client: ChatClient
  context: ExtractContext
  text: string
}

/** 调模型 + 解析；解析失败重试一次，仍失败就报错，不猜 */
export async function extractProposal(options: ExtractOptions): Promise<AiProposalDraft> {
  const { client, context, text } = options
  const base = buildMessages(text, context)

  const first = await client.complete(base)
  try {
    return normalizeProposal(parseJsonObject(first), context, text)
  } catch {
    const retry = await client.complete([
      ...base,
      { role: 'assistant', content: first.slice(0, 2000) },
      { role: 'user', content: '上面的输出不是合法 JSON。只输出一个合法的 JSON 对象，不要任何解释或代码块。' }
    ])
    return normalizeProposal(parseJsonObject(retry), context, text)
  }
}

/** 分支列表 → 「根/子」路径表，给 prompt 与界面共用 */
export function branchOptions(branches: Branch[], roleId: string): BranchOption[] {
  const byId = new Map(branches.map((branch) => [branch.id, branch]))
  return branches
    .filter((branch) => branch.roleId === roleId)
    .map((branch) => {
      const path: string[] = [branch.name]
      let parent = branch.parentId ? byId.get(branch.parentId) : undefined
      while (parent) {
        path.unshift(parent.name)
        parent = parent.parentId ? byId.get(parent.parentId) : undefined
      }
      return { id: branch.id, path }
    })
}
