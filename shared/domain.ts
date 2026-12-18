/**
 * 领域模型（S1 数据层）。
 * 约定见 D28：主键 UUID v4 文本、时间一律 epoch 毫秒、删除一律软删除。
 * 字段名用 camelCase；数据库列名用 snake_case，映射在 main/db/rows.ts 统一做。
 */

export type SecurityLevel = 'public' | 'shared' | 'encrypted' | 'strict'

export const SECURITY_LEVELS: readonly SecurityLevel[] = ['public', 'shared', 'encrypted', 'strict']
/** 密级严格程度，用于"子分支密级 ≥ 父分支"这类比较。 */
export const SECURITY_RANK: Record<SecurityLevel, number> = {
  public: 0,
  shared: 1,
  encrypted: 2,
  strict: 3
}

/** 加密 / 严密：不调用云端 AI、不接收 AI 结果（D3 / D13 / D30） */
export const SENSITIVE_LEVELS: readonly SecurityLevel[] = ['encrypted', 'strict']

export function isSensitiveLevel(level: SecurityLevel): boolean {
  return SENSITIVE_LEVELS.includes(level)
}

/** 公开分支也可能含未迁移的敏感明文。检索和导出须在计数、匹配之前检查。 */
export function isEntryUnavailable(entry: Pick<Entry, 'security' | 'locked'>, vaultLocked: boolean): boolean {
  return entry.locked === true || (vaultLocked && isSensitiveLevel(entry.security))
}

/**
 * 角色名 / 分支名 / 模板名的长度上限。
 *
 * 为什么收成一个常量：这个数同时出现在 IPC 校验（后端拒收）和输入框 `maxlength`
 * （前端不让敲）里，两处必须一致——不一致就是「打得进去、存不进去」，
 * 用户敲到第 61 个字才被一句红字打回来。改上限时只改这里。
 */
export const NAME_MAX_CHARS = 60

export type WeightTarget = 'entry' | 'branch'

export interface Role {
  id: string
  name: string
  icon: string | null
  color: string | null
  sort: number
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface Branch {
  id: string
  roleId: string
  parentId: string | null
  name: string
  templateId: string | null
  /** 生效密级（已按父链继承计算） */
  security: SecurityLevel
  /** 本分支自己的覆盖值；null = 继承父级 */
  securityOverride: SecurityLevel | null
  /** S8 加密预留：分支密钥标识 */
  cryptoRef: string | null
  sort: number
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export type TemplateFieldType = 'text' | 'number' | 'boolean' | 'date' | 'rating' | 'select'

export const TEMPLATE_FIELD_TYPES: readonly TemplateFieldType[] = [
  'text',
  'number',
  'boolean',
  'date',
  'rating',
  'select'
]

export const TEMPLATE_FIELD_LABEL: Record<TemplateFieldType, string> = {
  text: '文本',
  number: '数字',
  boolean: '是/否',
  date: '日期',
  rating: '评分',
  select: '单选'
}

export interface TemplateField {
  key: string
  type: TemplateFieldType
  label?: string
  /** rating 的最大值、select 的候选项等，类型相关 */
  options?: string[]
  max?: number
}

export interface Template {
  id: string
  name: string
  fields: TemplateField[]
  mergedInto: string | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export type FieldValue = string | number | boolean | null

export interface Entry {
  id: string
  primaryBranchId: string
  title: string
  bodyMd: string
  templateId: string | null
  fields: Record<string, FieldValue>
  roleIds: string[]
  security: SecurityLevel
  /**
   * 内容锁着（S8.4）：密文读不出来时 title/bodyMd/fields 一律是空的。
   * 界面看到 true 就显示「▣ 已加密」占位，不要渲染空字符串当成「这是空条目」。
   * 为什么用标志位而不是直接给密文：密文一旦漏给渲染进程，
   * 任何一个忘了判断的地方都会把 `sbenc:v1:...` 显示成人话。
   */
  locked?: boolean
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

/** 手动保存前留下的条目内容快照（D34）。归属、密级与关系不属于正文版本。 */
export interface EntryHistory {
  id: string
  entryId: string
  title: string
  bodyMd: string
  templateId: string | null
  fields: Record<string, FieldValue>
  /** 敏感历史锁定时内容清空，密文不会传到渲染进程。 */
  locked?: boolean
  createdAt: number
}

export interface Ref {
  id: string
  entryId: string
  branchId: string
  /** 手填权重 0–1；null = 跟随自动计算 */
  weightManual: number | null
  note: string | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface Attachment {
  id: string
  entryId: string
  sha256: string
  filename: string
  mime: string | null
  size: number
  parsed: boolean
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface WeightStat {
  targetType: WeightTarget
  targetId: string
  visitCount: number
  lastVisitAt: number | null
  /** "有多少东西指向我"：条目 = 被几个分支旁支引用；分支 = 挂了多少条目（主 + 旁） */
  refInCount: number
  updatedAt: number
}
