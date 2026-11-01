/**
 * 数据通道：把仓储层的能力按"一个方法一个通道"暴露给渲染进程。
 * 这一层只做三件事：参数校验、调用仓储、把错误变成可读的消息。
 * 不在这里写业务规则——密级继承、权重、去重都在仓储层。
 */
import { ipcMain } from 'electron'
import {
  IPC,
  type AddAttachmentPayload,
  type CreateBranchPayload,
  type CreateEntryPayload,
  type CreateRolePayload
} from '../../shared/ipc'
import type { WeightTarget } from '../../shared/domain'
import type { Repositories } from '../repos'
import { saveContent } from '../storage/content-store'

const MAX_ATTACHMENT_BYTES = 64 * 1024 * 1024

function text(value: unknown, field: string, maxLength = 300): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} 不能为空`)
  }
  const trimmed = value.trim()
  if (trimmed.length > maxLength) throw new Error(`${field} 太长（上限 ${maxLength} 字）`)
  return trimmed
}

export interface DataIpcOptions {
  /** 数据库可能还没就绪（迁移失败时就是 null），所以用 getter 而不是直接传仓储 */
  getRepos: () => Repositories | null
  /** 附件根目录：<userData>/attachments */
  attachmentsRoot: string
}

export function registerDataIpc(options: DataIpcOptions): void {
  const { getRepos, attachmentsRoot } = options

  const repos = (): Repositories => {
    const current = getRepos()
    if (!current) throw new Error('数据库未就绪，看看主进程日志里的 [db] 报错')
    return current
  }

  ipcMain.handle(IPC.ROLES_LIST, () => repos().roles.list())

  ipcMain.handle(IPC.ROLES_CREATE, (_event, payload: CreateRolePayload) => {
    return repos().roles.create({ name: text(payload?.name, '角色名', 40) })
  })

  ipcMain.handle(IPC.BRANCHES_LIST, (_event, roleId: string) => {
    return repos().branches.listByRole(text(roleId, 'roleId', 64))
  })

  ipcMain.handle(IPC.BRANCHES_CREATE, (_event, payload: CreateBranchPayload) => {
    return repos().branches.create({
      roleId: text(payload?.roleId, 'roleId', 64),
      parentId: payload?.parentId ?? null,
      name: text(payload?.name, '分支名', 60),
      securityOverride: payload?.securityOverride ?? null
    })
  })

  ipcMain.handle(IPC.ENTRIES_CREATE, (_event, payload: CreateEntryPayload) => {
    const entry = repos().entries.create({
      primaryBranchId: text(payload?.primaryBranchId, '分支', 64),
      title: text(payload?.title, '标题', 200),
      bodyMd: typeof payload?.bodyMd === 'string' ? payload.bodyMd : '',
      security: payload?.security,
      roleIds: Array.isArray(payload?.roleIds) ? payload.roleIds : []
    })
    return entry
  })

  ipcMain.handle(IPC.ENTRIES_LIST, (_event, branchId: string) => {
    return repos().entries.listByBranch(text(branchId, 'branchId', 64), { limit: 100 })
  })

  ipcMain.handle(IPC.ATTACHMENTS_LIST, (_event, entryId: string) => {
    return repos().attachments.listByEntry(text(entryId, 'entryId', 64))
  })

  ipcMain.handle(IPC.ATTACHMENTS_ADD, async (_event, payload: AddAttachmentPayload) => {
    const entryId = text(payload?.entryId, 'entryId', 64)
    const filename = text(payload?.filename, '文件名', 200)
    const bytes = payload?.bytes

    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      throw new Error('附件内容为空')
    }
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error(`附件超过 ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`)
    }
    if (!repos().entries.get(entryId)) throw new Error('条目不存在，先保存条目再挂附件')

    const stored = await saveContent(attachmentsRoot, bytes)
    const attachment = repos().attachments.add({
      entryId,
      sha256: stored.sha256,
      filename,
      mime: typeof payload.mime === 'string' ? payload.mime : null,
      size: stored.size
    })

    return { attachment, path: stored.path }
  })

  ipcMain.handle(IPC.WEIGHTS_TOUCH, (_event, target: WeightTarget, id: string) => {
    if (target !== 'entry' && target !== 'branch') throw new Error(`未知的权重目标：${String(target)}`)
    repos().weights.touchVisit(target, text(id, 'targetId', 64))
  })
}
