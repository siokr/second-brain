/** 主进程与渲染进程按方法注册专用通道，preload 不暴露 ipcRenderer。参数只传普通值（D29）。 */
import type {
  Attachment,
  Branch,
  Entry,
  EntryHistory,
  FieldValue,
  Role,
  SecurityLevel,
  Template,
  TemplateFieldType,
  WeightTarget
} from './domain'
import type { AppInfo } from './app-info'
import type {
  AiStatus,
  AiConnectionCode,
  ApplyPayload,
  ApplyTreePayload,
  ApplyTreeResult,
  ExtractPayload,
  ExtractResult,
  SaveAiConfigPayload,
  SuggestTreePayload,
  SuggestTreeResult
} from './ai'
import type {
  ConfirmImportPayload,
  ConfirmImportResult,
  ImportJob,
  PrepareImportPayload,
  ProcessImportPayload
} from './import'
import type { GraphPositionInput, GraphQuery, GraphQueryOutcome, GraphWriteOutcome } from './graph-ipc'
import type { RestorePackagePreview, RestoreParentSelection, RestoreRunInput, RestoreRunOutcome } from './backup-restore'
import type { StatsSnapshot } from './stats-ipc'
import type { SearchPayload, SearchOutcome } from './search-ipc'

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
  BRANCHES_IMPACT: 'data:branches:impact',
  BRANCH_WEIGHTS: 'data:branches:weights',
  ENTRIES_CREATE: 'data:entries:create',
  ENTRIES_LIST: 'data:entries:list',
  ENTRIES_UPDATE: 'data:entries:update',
  ENTRIES_REMOVE: 'data:entries:remove',
  ENTRIES_HISTORY_LIST: 'data:entries:history:list',
  ENTRIES_HISTORY_RESTORE: 'data:entries:history:restore',
  TEMPLATES_LIST: 'data:templates:list',
  TEMPLATES_CREATE: 'data:templates:create',
  TEMPLATES_UPDATE: 'data:templates:update',
  TEMPLATES_MERGE: 'data:templates:merge',
  TEMPLATES_REMOVE: 'data:templates:remove',
  ATTACHMENTS_ADD: 'data:attachments:add',
  ATTACHMENTS_LIST: 'data:attachments:list',
  /**
   * 读回附件字节（#12 粘贴图片的内联渲染）。
   * 只按 sha256 读，不按任意路径 —— 见 main/storage/content-store.ts 里的注释。
   */
  ATTACHMENTS_BYTES: 'data:attachments:bytes',
  WEIGHTS_TOUCH: 'data:weights:touch',
  REFS_ADD: 'data:refs:add',
  REFS_LIST: 'data:refs:list-by-entry',
  REFS_BY_BRANCH: 'data:refs:list-by-branch',
  REFS_SET_WEIGHT: 'data:refs:set-weight',
  REFS_REMOVE: 'data:refs:remove',

  AI_TEST_CONNECTION: 'ai:test-connection',
  AI_STATUS: 'ai:status',
  AI_SAVE_CONFIG: 'ai:save-config',
  AI_EXTRACT: 'ai:extract',
  AI_APPLY: 'ai:apply',
  AI_SUGGEST_TREE: 'ai:suggest-tree',
  TREE_APPLY: 'tree:apply',

  IMPORT_PICK: 'import:pick',
  IMPORT_PREPARE: 'import:prepare',
  IMPORT_PROCESS: 'import:process',
  IMPORT_CONFIRM: 'import:confirm',
  IMPORT_CURRENT: 'import:current',
  IMPORT_CLEAR: 'import:clear',

  MIRROR_STATUS: 'mirror:status',
  MIRROR_SYNC: 'mirror:sync-now',
  MIRROR_CHOOSE_ROOT: 'mirror:choose-root',

  VAULT_STATUS: 'vault:status',
  VAULT_INITIALIZE: 'vault:initialize',
  VAULT_UNLOCK: 'vault:unlock',
  VAULT_UNLOCK_RECOVERY: 'vault:unlock-recovery',
  VAULT_LOCK: 'vault:lock',
  VAULT_CHANGE_PASSWORD: 'vault:change-password',
  VAULT_RESET_PASSWORD: 'vault:reset-password',
  VAULT_VERIFY_RECOVERY: 'vault:verify-recovery',
  VAULT_MIGRATE: 'vault:migrate',
  VAULT_PENDING_MIGRATION: 'vault:pending-migration',
  EXPORT_DATA: 'export:data',

  BACKUP_STATUS: 'backup:status',
  BACKUP_SET_PASSWORD: 'backup:set-password',
  BACKUP_CLEAR_PASSWORD: 'backup:clear-password',
  BACKUP_UPDATE: 'backup:update',
  BACKUP_RUN: 'backup:run',
  BACKUP_RESTORE_PICK_PACKAGE: 'backup:restore:pick-package',
  BACKUP_RESTORE_PICK_PARENT: 'backup:restore:pick-parent',
  BACKUP_RESTORE_RUN: 'backup:restore:run',

  SEARCH_RUN: 'search:run',
  QA_ROLE: 'qa:role',
  QA_BRANCHES: 'qa:branches',
  QA_SEARCH: 'qa:search',
  QA_LOCATE: 'qa:locate',
  QA_CLEAR: 'qa:clear',
  QA_INVALIDATED: 'qa:invalidated',

  /* 统计（S23C） */
  STATS_QUERY: 'stats:query',

  GRAPH_LAYOUT: 'graph:layout',
  GRAPH_QUERY: 'graph:query',
  GRAPH_SAVE_POSITION: 'graph:save-position',
  GRAPH_CLEAR_POSITIONS: 'graph:clear-positions',
  GRAPH_SET_EXPANDED: 'graph:set-expanded'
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
  /** 锁定时只计公开及 shared 条目，不代表该角色的全部条目。 */
  visibleOnly: boolean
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
  primaryBranchId?: string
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
  visibleEntries: number
  filesWritten: number
  filesRemoved: number
  hasHidden: boolean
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

/** 锁定时只多一个布尔占位。 */
export interface VisibleList<T> { items: T[]; hasLocked: boolean }

import type { BranchImpact } from './branch-ipc'
export type { BranchImpact }

import type { QaSendBridge, QaSearchPayload, QaSearchResult, QaLocatePayload, QaLocateResult } from './qa'

/** preload 通过 contextBridge 暴露给渲染进程的全部能力。 */
export interface BridgeApi extends QaSendBridge {
  qaRole(roleId: string): void
  qaBranches(): Promise<{ value: string; label: string }[]>
  qaHybrid(payload: QaSearchPayload, question: string): Promise<QaSearchResult>
  qaDownload(): Promise<boolean>
  qaSearch(payload: QaSearchPayload): Promise<QaSearchResult>
  qaLocate(payload: QaLocatePayload): Promise<QaLocateResult>
  qaClear(): void
  onQaInvalidated(callback: () => void): () => void
  getAppInfo(): Promise<AppInfo>

  listRoles(): Promise<Role[]>
  createRole(input: CreateRolePayload): Promise<Role>
  /** 每个角色的分支数 / 条目数，命令面板用（U20）；只读 */
  roleStats(): Promise<RoleStats[]>

  listBranches(roleId: string): Promise<Branch[]>
  createBranch(input: CreateBranchPayload): Promise<Branch>
  renameBranch(input: RenameBranchPayload): Promise<Branch>
  moveBranch(input: MoveBranchPayload): Promise<Branch>
  branchImpact(branchId: string): Promise<BranchImpact>
  removeBranch(branchId: string): Promise<void>
  /** 分支 id → 自动权重（0–1），用来画分支热度的细条 */
  branchWeights(roleId: string): Promise<Record<string, number>>

  createEntry(input: CreateEntryPayload): Promise<Entry>
  updateEntry(input: UpdateEntryPayload): Promise<Entry>
  removeEntry(entryId: string): Promise<void>
  listEntries(branchId: string): Promise<VisibleList<Entry>>
  listEntryHistory(entryId: string): Promise<EntryHistory[]>
  restoreEntryHistory(entryId: string, historyId: string): Promise<Entry>

  listTemplates(): Promise<Template[]>
  createTemplate(input: CreateTemplatePayload): Promise<Template>
  updateTemplate(input: UpdateTemplatePayload): Promise<Template>
  mergeTemplates(input: MergeTemplatePayload): Promise<void>
  removeTemplate(templateId: string): Promise<void>

  addAttachment(input: AddAttachmentPayload): Promise<AddAttachmentResult>
  listAttachments(entryId: string): Promise<Attachment[]>
  /** 按 sha256 读附件字节，返回 Uint8Array（渲染器转成 data: URL 内联显示） */
  readAttachment(sha256: string): Promise<Uint8Array>

  addRef(input: AddRefPayload): Promise<RefDetail>
  listRefs(entryId: string): Promise<RefDetail[]>
  listSideEntries(branchId: string): Promise<VisibleList<SideEntry>>
  setRefWeight(input: SetRefWeightPayload): Promise<RefDetail>
  removeRef(refId: string): Promise<void>

  touchVisit(target: WeightTarget, id: string): Promise<void>

  testAiConnection(): Promise<AiConnectionCode>
  aiStatus(): Promise<AiStatus>
  saveAiConfig(payload: SaveAiConfigPayload): Promise<AiStatus>
  aiExtract(payload: ExtractPayload): Promise<ExtractResult>
  aiApply(payload: ApplyPayload): Promise<Entry>

  aiSuggestTree(payload: SuggestTreePayload): Promise<SuggestTreeResult>
  applyTree(payload: ApplyTreePayload): Promise<ApplyTreeResult>

  pickImportFiles(): Promise<string[]>
  prepareImport(payload: PrepareImportPayload): Promise<ImportJob>
  processImportItem(payload: ProcessImportPayload): Promise<ImportJob>
  confirmImport(payload: ConfirmImportPayload): Promise<ConfirmImportResult>
  currentImportJob(): Promise<ImportJob | null>
  clearImportJob(): Promise<void>

  mirrorStatus(): Promise<MirrorStatus>
  mirrorSync(): Promise<MirrorSyncResult | null>
  chooseMirrorRoot(): Promise<string | null>

  vaultStatus(): Promise<VaultStatus>
  vaultInitialize(password: string): Promise<InitializeOutcome>
  vaultUnlock(password: string): Promise<UnlockResult>
  vaultUnlockWithRecovery(code: string): Promise<UnlockResult>
  vaultLock(): Promise<VaultSimpleOk>
  vaultChangePassword(payload: { oldPassword: string; newPassword: string }): Promise<VaultSimpleOk>
  vaultResetPassword(payload: { recovery: string; newPassword: string }): Promise<UnlockResult>
  vaultVerifyRecovery(code: string): Promise<{ ok: true } | VaultFailure>
  vaultPendingMigration(): Promise<{ count: number }>
  vaultMigrate(): Promise<VaultMigrateResult>

  /* 导出（S9） */
  exportData(payload: ExportPayload): Promise<ExportResult>

  /* 加密备份（S10） */
  backupStatus(): Promise<BackupStatusPayload>
  backupSetPassword(password: string): Promise<BackupPasswordOutcome>
  backupClearPassword(): Promise<{ ok: true } | VaultFailure>
  backupUpdate(patch: { enabled?: boolean; hour?: number; keep?: number }): Promise<BackupUpdateOutcome>
  backupRun(): Promise<BackupRunResult>
  backupRestorePickPackage(): Promise<RestorePackagePreview | null>
  backupRestorePickParent(selectionToken: string): Promise<RestoreParentSelection | null>
  backupRestoreRun(input: RestoreRunInput): Promise<RestoreRunOutcome>

  /* 检索（S11） */
  searchRun(payload: SearchPayload): Promise<SearchOutcome>

  /* 统计（S23C） */
  statsQuery(): Promise<StatsSnapshot>

  /* 关系视图（S12） */
  graphLayout(): Promise<GraphOutcome>
  graphQuery(input: GraphQuery): Promise<GraphQueryOutcome>
  graphSavePosition(input: GraphPositionInput): Promise<GraphWriteOutcome>
  graphClearPositions(input: { scopeKey: string }): Promise<GraphWriteOutcome>
  graphSetExpanded(input: { scopeKey: string; branchId: string; pinned: boolean }): Promise<GraphWriteOutcome>
}

/* ── 保险库（S8.3）─────────────────────────────────────────
 * 主密钥永不过桥：渲染进程只看得到状态，拿不到任何密钥材料。
 */

export interface VaultSessionInfo {
  /** 剩余天数（向上取整） */
  daysLeft: number
  expiresAt: number
}

export interface VaultStatus {
  /** vault.json 是否存在（用户是否设置过主密码） */
  initialized: boolean
  /** 当前是否已解锁（内存里有主密钥） */
  unlocked: boolean
  /** 有多少分支持有密钥（界面用来显示「N 个分支已加密」） */
  encryptedBranchCount: number
  /** 30 天免密的剩余情况；null = 没有有效会话 */
  session: VaultSessionInfo | null
  /** safeStorage 是否可用（不可用时不能启用免密） */
  encryptionAvailable: boolean
}

export interface VaultFailure {
  ok: false
  code: string
  /** 说人话的说明（不含密码学原文） */
  message: string
  /** 下一步怎么做 */
  hint: string
}

export interface VaultOk {
  ok: true
  status: VaultStatus
  /** 免密启用失败时的提示（不影响解锁本身成功） */
  sessionWarning?: string | null
}

/**
 * lock / changePassword 这类只回 ok 的通道。
 *
 * 为什么不复用 VaultOk：`VaultOk | VaultFailure` 是**联合类型**，
 * 只有两边的形状足够区分时 TypeScript 才能收窄。如果 lock 返回 VaultOk，
 * 而调用方写 `if (!result.ok) showFailure(result)`，
 * 编译器无法确定 result 一定是失败分支——这是真实踩到的类型错误。
 * 把「可能失败的解锁」和「不会失败的锁定」分成两个类型，
 * 调用方就不需要任何断言。
 */
export interface VaultSimpleOk {
  ok: true
  status: VaultStatus
}

export type UnlockResult = VaultOk | VaultFailure

export interface InitializeResult {
  ok: true
  /** 恢复码。这是它唯一一次出现的地方，界面必须让用户抄下来 */
  recovery: { words: string[]; text: string }
  status: VaultStatus
  /** 免密启用失败时的提示（不影响主密码设置成功） */
  sessionWarning: string | null
}

export type InitializeOutcome = InitializeResult | VaultFailure

/**
 * 存量迁移的结果（S8.4）。
 *
 * `backupDeleted` 是给用户看的关键信息：为了让加密真正生效，
 * 迁移成功后会**删掉那份明文备份**。用户需要知道这件事发生了。
 */
export interface VaultMigrateResult {
  ok: boolean
  /** 新加密了多少条 */
  migrated: number
  /** 本来就是密文、跳过的 */
  alreadySealed: number
  /** 失败/校验不符的条目（ok=false 时非空） */
  failures: { entryId: string; problem: string }[]
  /** 是否删除了明文备份 */
  backupDeleted: boolean
  /** 备份路径（失败时用户需要它来恢复） */
  backupPath: string | null
  /** 说人话的结论 */
  message: string
}

/* ── 导出（S9）─────────────────────────────────────────── */

export type ExportFormat = 'markdown' | 'json' | 'vault' | 'phone'

export type ExportScopePayload =
  | { kind: 'all' }
  | { kind: 'role'; roleId: string }
  | { kind: 'branch'; branchId: string }
  | { kind: 'minSecurity'; level: SecurityLevel }

export interface ExportPayload {
  format: ExportFormat
  scope: ExportScopePayload
  /** 仅 .vault 需要 */
  packagePassword?: string
}

export interface ExportResult {
  ok: true
  /** 写到哪个文件了 */
  path: string
  fileName: string
  bytes: number
  /** 实际导出条数 */
  entries: number
  /** false 表示这份导出不完整（不报缺多少条——D51） */
  complete: boolean
  message: string
  /** 不完整时的具体原因（说人话） */
  incompleteReason: string
}

/* ── 加密备份（S10）────────────────────────────────────── */

export interface BackupConfigView {
  enabled: boolean
  /** 备份时间点（0–23 点） */
  hour: number
  /** 滚动保留份数 */
  keep: number
  /** 上次成功备份的时刻；null = 从未备份 */
  lastBackupAt: number | null
  /** 上次失败的原因；null = 没有失败 */
  lastError: string | null
  /** 备份密码是否已设置（**不会返回密码本身**） */
  hasPassword: boolean
}

export interface BackupEntryView {
  dir: string
  file: string
  bytes: number
  at: number
  /** 包头部（不解密可读）：含不含 vault.json 等 */
  header: {
    at: number
    appVersion: string
    schemaVersion: number
    counts: { table: string; count: number }[]
    hasVaultMeta: boolean
    keySlots: ('password' | 'recovery')[]
    databaseBytes: number
  } | null
}

export interface BackupStatusPayload {
  ok: true
  config: BackupConfigView
  /** 本次会话里最后一次备份的结果 */
  last: {
    ok: boolean
    message: string
    file: string | null
    trigger: string
    at: number
  } | null
  backups: BackupEntryView[]
}

export type BackupPasswordOutcome =
  | { ok: true; config: BackupConfigView }
  | VaultFailure

export type BackupUpdateOutcome =
  | { ok: true; config: BackupConfigView }
  | VaultFailure

export type BackupRunResult =
  | { ok: true; message: string; file: string | null; verifyOk: boolean; verifyProblem: string | null }
  | VaultFailure

/* ── 检索（S11 / S24）────────────────────────────────────────
 * 载荷与结果在 search-ipc.ts（文件大小的硬上限）；这里只管通道与转发。
 */

/* ── 关系视图（S12）─────────────────────────────────────────
 * 坐标在主进程算完再过来：布局是纯数学，有测试守；
 * 渲染层只负责把 x/y 画成 SVG，不掺"谁该放在哪"的判断。
 */

export interface GraphNodeView {
  id: string
  label: string
  kind: 'role' | 'branch'
  roleId: string
  /** 所属角色名：渲染层按它 hash 出角色色，与左栏/分支树保持同一个颜色 */
  roleName: string
  /** 角色自定义色；null = 按角色名 hash */
  color: string | null
  security: SecurityLevel
  entryCount: number
  depth: number
  x: number
  y: number
  width: number
  /** 该节点内容读不出来（加密分支 + 保险库锁定） */
  locked: boolean
}

export interface GraphEdgeView {
  id: string
  kind: 'tree' | 'ref'
  from: string
  to: string
  /** 引用权重 0–1，用来决定线粗 */
  weight?: number
  note?: string | null
  /** 引用指向的条目标题；锁定时为 null（**不用占位串**） */
  entryTitle?: string | null
}

export type GraphOutcome =
  | {
      ok: true
      nodes: GraphNodeView[]
      edges: GraphEdgeView[]
      bounds: { minX: number; minY: number; maxX: number; maxY: number }
      /** 布局常量（渲染层按它画框，避免两边各写一套数字） */
      nodeHeight: number
      vaultLocked: boolean
      /** 有内容因锁定没画出来（布尔，不带数量——D51） */
      hasLockedBranches: boolean
      /** 指向已删条目、没画出来的引用数 */
      skippedRefs: number
      message: string
    }
  | VaultFailure

/* Renderer-neutral S17 contract lives separately to keep this transport file bounded. */
export * from './graph-semantic'
export * from './graph-ipc'
export * from './stats-ipc'
export * from './search-ipc'
