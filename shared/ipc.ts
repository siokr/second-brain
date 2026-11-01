/**
 * 主进程 ↔ 渲染进程的数据通道。
 *
 * 规矩（沿袭 S0 的安全基线）：
 * - 一个方法一个通道，通道名集中在这里登记；
 * - preload 只暴露具体函数，不透传 ipcRenderer；
 * - 载荷类型两端共用，写错了在编译期就报。
 */
import type {
  Attachment,
  Branch,
  Entry,
  Role,
  SecurityLevel,
  WeightTarget
} from './domain'
import type { AppInfo } from './app-info'

export const IPC = {
  APP_INFO: 'app:get-info',
  ROLES_LIST: 'data:roles:list',
  ROLES_CREATE: 'data:roles:create',
  BRANCHES_LIST: 'data:branches:list',
  BRANCHES_CREATE: 'data:branches:create',
  ENTRIES_CREATE: 'data:entries:create',
  ENTRIES_LIST: 'data:entries:list',
  ATTACHMENTS_ADD: 'data:attachments:add',
  ATTACHMENTS_LIST: 'data:attachments:list',
  WEIGHTS_TOUCH: 'data:weights:touch'
} as const

export interface CreateRolePayload {
  name: string
}

export interface CreateBranchPayload {
  roleId: string
  parentId: string | null
  name: string
  securityOverride?: SecurityLevel | null
}

export interface CreateEntryPayload {
  primaryBranchId: string
  title: string
  bodyMd: string
  security: SecurityLevel
  roleIds: string[]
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

/** preload 通过 contextBridge 暴露给渲染进程的全部能力。 */
export interface BridgeApi {
  getAppInfo(): Promise<AppInfo>

  listRoles(): Promise<Role[]>
  createRole(input: CreateRolePayload): Promise<Role>

  listBranches(roleId: string): Promise<Branch[]>
  createBranch(input: CreateBranchPayload): Promise<Branch>

  createEntry(input: CreateEntryPayload): Promise<Entry>
  listEntries(branchId: string): Promise<Entry[]>

  addAttachment(input: AddAttachmentPayload): Promise<AddAttachmentResult>
  listAttachments(entryId: string): Promise<Attachment[]>

  touchVisit(target: WeightTarget, id: string): Promise<void>
}
