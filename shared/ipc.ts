/**
 * 主进程 ↔ 渲染进程的数据通道。
 *
 * 规矩（沿袭 S0 的安全基线）：
 * - 一个方法一个通道，通道名集中在这里登记；
 * - preload 只暴露具体函数，不透传 ipcRenderer；
 * - 载荷类型两端共用，写错了在编译期就报；
 * - 过桥的参数必须是普通值（D29）：Vue 的 reactive/ref 先拷贝再传。
 */
import type {
  Attachment,
  Branch,
  Entry,
  FieldValue,
  Role,
  SecurityLevel,
  Template,
  TemplateFieldType,
  WeightTarget
} from './domain'
import type { AppInfo } from './app-info'
import type { AiStatus, ApplyPayload, ExtractPayload, ExtractResult, SaveAiConfigPayload } from './ai'
import type {
  ConfirmImportPayload,
  ConfirmImportResult,
  ImportJob,
  PrepareImportPayload,
  ProcessImportPayload
} from './import'

export const IPC = {
  APP_INFO: 'app:get-info',
  ROLES_LIST: 'data:roles:list',
  ROLES_CREATE: 'data:roles:create',
  ROLES_STATS: 'data:roles:stats',
  BRANCHES_LIST: 'data:branches:list',
  BRANCHES_CREATE: 'data:branches:create',
  BRANCHES_RENAME: 'data:branches:rename',
  BRANCHES_MOVE: 'data:branches:move',
  BRANCHES_REMOVE: 'data:branches:remove',
  BRANCH_WEIGHTS: 'data:branches:weights',
  ENTRIES_CREATE: 'data:entries:create',
  ENTRIES_LIST: 'data:entries:list',
  ENTRIES_UPDATE: 'data:entries:update',
  ENTRIES_REMOVE: 'data:entries:remove',
  TEMPLATES_LIST: 'data:templates:list',
  TEMPLATES_CREATE: 'data:templates:create',
  TEMPLATES_UPDATE: 'data:templates:update',
  TEMPLATES_MERGE: 'data:templates:merge',
  TEMPLATES_REMOVE: 'data:templates:remove',
  ATTACHMENTS_ADD: 'data:attachments:add',
  ATTACHMENTS_LIST: 'data:attachments:list',
  WEIGHTS_TOUCH: 'data:weights:touch',
  REFS_ADD: 'data:refs:add',
  REFS_LIST: 'data:refs:list-by-entry',
  REFS_BY_BRANCH: 'data:refs:list-by-branch',
  REFS_SET_WEIGHT: 'data:refs:set-weight',
  REFS_REMOVE: 'data:refs:remove',

  AI_STATUS: 'ai:status',
  AI_SAVE_CONFIG: 'ai:save-config',
  AI_EXTRACT: 'ai:extract',
  AI_APPLY: 'ai:apply',

  IMPORT_PICK: 'import:pick',
  IMPORT_PREPARE: 'import:prepare',
  IMPORT_PROCESS: 'import:process',
  IMPORT_CONFIRM: 'import:confirm',
  IMPORT_CURRENT: 'import:current',
  IMPORT_CLEAR: 'import:clear',

  MIRROR_STATUS: 'mirror:status',
  MIRROR_SYNC: 'mirror:sync-now',
  MIRROR_CHOOSE_ROOT: 'mirror:choose-root'
} as const

export interface CreateRolePayload {
  name: string
}

/**
 * 命令面板每行要显示「N 分支 · M 条」（U20）。
 * 只读统计，一次往返拿全部角色，避免 1 + Σ(1 + B_i) 次调用。
 */
export interface RoleStats {
  roleId: string
  branchCount: number
  entryCount: number
}

export interface CreateBranchPayload {
  roleId: string
  parentId: string | null
  name: string
  securityOverride?: SecurityLevel | null
}

export interface RenameBranchPayload {
  branchId: string
  name: string
}

export interface MoveBranchPayload {
  branchId: string
  parentId: string | null
}

export interface CreateEntryPayload {
  primaryBranchId: string
  title: string
  bodyMd: string
  security: SecurityLevel
  roleIds: string[]
  templateId?: string | null
  fields?: Record<string, FieldValue>
}

export interface UpdateEntryPayload {
  entryId: string
  title?: string
  bodyMd?: string
  templateId?: string | null
  fields?: Record<string, FieldValue>
  security?: SecurityLevel
  roleIds?: string[]
}

export interface TemplateFieldPayload {
  key: string
  type: TemplateFieldType
  label?: string
  options?: string[]
  max?: number
}

export interface CreateTemplatePayload {
  name: string
  fields?: TemplateFieldPayload[]
}

export interface UpdateTemplatePayload {
  templateId: string
  name?: string
  fields?: TemplateFieldPayload[]
}

export interface MergeTemplatePayload {
  fromId: string
  toId: string
}

export interface AddAttachmentPayload {
  entryId: string
  filename: string
  mime: string | null
  /** 文件原始字节；主进程据此算 sha256 并按内容寻址落盘 */
  bytes: Uint8Array
}

export interface AddAttachmentResult {
  attachment: Attachment
  /** 内容寻址后的绝对路径，界面上用来告诉用户"文件落哪了" */
  path: string
}

export interface AddRefPayload {
  entryId: string
  branchId: string
  note?: string | null
  /** 手填权重 0–1；不填 = 按公式自动 */
  weightManual?: number | null
}

export interface SetRefWeightPayload {
  refId: string
  /** null = 清掉手填值，回到自动 */
  weightManual: number | null
}

/** 一条旁支引用 + 它落到界面上的样子 */
export interface RefDetail {
  id: string
  branchId: string
  branchName: string
  note: string | null
  weightManual: number | null
  weight: number
  autoWeight: number
}

export interface MirrorSyncResult {
  root: string
  entries: number
  filesWritten: number
  filesRemoved: number
  encryptedBranches: number
  at: number
}

export interface MirrorStatus {
  root: string
  lastSyncAt: number | null
  result: MirrorSyncResult | null
}

/** 某个分支下"挂在旁边"的条目（不是它的主路径） */
export interface SideEntry {
  refId: string
  weight: number
  note: string | null
  entry: Entry
}

/** preload 通过 contextBridge 暴露给渲染进程的全部能力。 */
export interface BridgeApi {
  getAppInfo(): Promise<AppInfo>

  listRoles(): Promise<Role[]>
  createRole(input: CreateRolePayload): Promise<Role>
  /** 每个角色的分支数 / 条目数，命令面板用（U20）；只读 */
  roleStats(): Promise<RoleStats[]>

  listBranches(roleId: string): Promise<Branch[]>
  createBranch(input: CreateBranchPayload): Promise<Branch>
  renameBranch(input: RenameBranchPayload): Promise<Branch>
  moveBranch(input: MoveBranchPayload): Promise<Branch>
  removeBranch(branchId: string): Promise<void>
  /** 分支 id → 自动权重（0–1），用来画分支热度的细条 */
  branchWeights(roleId: string): Promise<Record<string, number>>

  createEntry(input: CreateEntryPayload): Promise<Entry>
  updateEntry(input: UpdateEntryPayload): Promise<Entry>
  removeEntry(entryId: string): Promise<void>
  listEntries(branchId: string): Promise<Entry[]>

  listTemplates(): Promise<Template[]>
  createTemplate(input: CreateTemplatePayload): Promise<Template>
  updateTemplate(input: UpdateTemplatePayload): Promise<Template>
  mergeTemplates(input: MergeTemplatePayload): Promise<void>
  removeTemplate(templateId: string): Promise<void>

  addAttachment(input: AddAttachmentPayload): Promise<AddAttachmentResult>
  listAttachments(entryId: string): Promise<Attachment[]>

  addRef(input: AddRefPayload): Promise<RefDetail>
  listRefs(entryId: string): Promise<RefDetail[]>
  listSideEntries(branchId: string): Promise<SideEntry[]>
  setRefWeight(input: SetRefWeightPayload): Promise<RefDetail>
  removeRef(refId: string): Promise<void>

  touchVisit(target: WeightTarget, id: string): Promise<void>

  aiStatus(): Promise<AiStatus>
  saveAiConfig(payload: SaveAiConfigPayload): Promise<AiStatus>
  aiExtract(payload: ExtractPayload): Promise<ExtractResult>
  aiApply(payload: ApplyPayload): Promise<Entry>

  pickImportFiles(): Promise<string[]>
  prepareImport(payload: PrepareImportPayload): Promise<ImportJob>
  processImportItem(payload: ProcessImportPayload): Promise<ImportJob>
  confirmImport(payload: ConfirmImportPayload): Promise<ConfirmImportResult>
  currentImportJob(): Promise<ImportJob | null>
  clearImportJob(): Promise<void>

  mirrorStatus(): Promise<MirrorStatus>
  mirrorSync(): Promise<MirrorSyncResult | null>
  chooseMirrorRoot(): Promise<string | null>
}
