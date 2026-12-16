/**
 * 数据通道：把仓储层的能力按"一个方法一个通道"暴露给渲染进程。
 * 这一层只做三件事：参数校验、调用仓储、把错误变成可读的消息。
 * 不在这里写业务规则——密级继承、权重、去重都在仓储层。
 */
import { ipcMain } from 'electron'
import {
  IPC,
  type AddAttachmentPayload,
  type AddRefPayload,
  type CreateBranchPayload,
  type CreateEntryPayload,
  type CreateRolePayload,
  type CreateTemplatePayload,
  type MergeTemplatePayload,
  type MoveBranchPayload,
  type RefDetail,
  type RenameBranchPayload,
  type RoleStats,
  type SetRefWeightPayload,
  type TemplateFieldPayload,
  type UpdateEntryPayload,
  type UpdateTemplatePayload
} from '../../shared/ipc'
import type { WeightTarget } from '../../shared/domain'
import { NAME_MAX_CHARS, TEMPLATE_FIELD_TYPES, isSensitiveLevel, type TemplateField } from '../../shared/domain'
import type { RefWithWeight, Repositories } from '../repos'
import { readContent, saveContent } from '../storage/content-store'

const MAX_ATTACHMENT_BYTES = 64 * 1024 * 1024

function text(value: unknown, field: string, maxLength = 300): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} 不能为空`)
  }
  const trimmed = value.trim()
  if (trimmed.length > maxLength) throw new Error(`${field} 太长（上限 ${maxLength} 字）`)
  return trimmed
}

/** 字段定义校验：key 不能空、不能重复，类型必须是六种之一 */
function normalizeFields(fields: TemplateFieldPayload[] | undefined): TemplateField[] {
  if (!fields) return []
  const seen = new Set<string>()
  return fields.map((field, index) => {
    const key = text(field?.key, `第 ${index + 1} 个字段的 key`, 40)
    if (seen.has(key)) throw new Error(`字段 key 重复：${key}`)
    seen.add(key)
    if (!TEMPLATE_FIELD_TYPES.includes(field.type)) throw new Error(`字段「${key}」的类型不支持：${String(field.type)}`)
    const out: TemplateField = { key, type: field.type }
    if (field.label) out.label = field.label
    if (field.type === 'select') {
      const options = (field.options ?? []).map((option) => option.trim()).filter(Boolean)
      if (options.length === 0) throw new Error(`单选字段「${key}」至少要有一个选项`)
      out.options = options
    }
    if (field.type === 'rating') {
      const max = field.max ?? 5
      if (!Number.isInteger(max) || max < 2 || max > 10) throw new Error(`评分字段「${key}」的分值要在 2–10`)
      out.max = max
    }
    return out
  })
}

export interface DataIpcOptions {  /** 数据库可能还没就绪（迁移失败时就是 null），所以用 getter 而不是直接传仓储 */
  getRepos: () => Repositories | null
  isVaultLocked: () => boolean
  /** 附件根目录：<userData>/attachments */
  attachmentsRoot: string
}

export function registerDataIpc(options: DataIpcOptions): void {
  const { getRepos, attachmentsRoot, isVaultLocked } = options

  const repos = (): Repositories => {
    const current = getRepos()
    if (!current) throw new Error('数据库未就绪，看看主进程日志里的 [db] 报错')
    return current
  }

  const ENTRY_UNAVAILABLE = '条目不可用；保险库锁定时请先解锁'
  const canReadEntry = (entryId: string): boolean => {
    const entry = repos().entries.get(entryId)
    return Boolean(entry && (!isVaultLocked() || !isSensitiveLevel(entry.security)))
  }
  const requireReadableEntry = (entryId: string): void => {
    if (!canReadEntry(entryId)) throw new Error(ENTRY_UNAVAILABLE)
  }
  const requireReadableRef = (refId: string): void => {
    const ref = repos().refs.get(refId)
    if (!ref) throw new Error(ENTRY_UNAVAILABLE)
    requireReadableEntry(ref.entryId)
  }

  ipcMain.handle(IPC.ROLES_LIST, () => repos().roles.list())

  ipcMain.handle(IPC.ROLES_CREATE, (_event, payload: CreateRolePayload) => {
    return repos().roles.create({ name: text(payload?.name, '角色名', 40) })
  })

  // 命令面板的「N 分支 · M 条」：一次往返拿全，纯读（U20）
  ipcMain.handle(IPC.ROLES_STATS, (): RoleStats[] => {
    const r = repos()
    const visibleOnly = isVaultLocked()
    return r.roles.list().map((role) => ({
      roleId: role.id,
      branchCount: r.branches.listByRole(role.id).length,
      entryCount: r.entries.countByRole(role.id, visibleOnly),
      visibleOnly
    }))
  })

  ipcMain.handle(IPC.BRANCHES_LIST, (_event, roleId: string) => {
    return repos().branches.listByRole(text(roleId, 'roleId', 64))
  })

  ipcMain.handle(IPC.BRANCHES_CREATE, (_event, payload: CreateBranchPayload) => {
    return repos().branches.create({
      roleId: text(payload?.roleId, 'roleId', 64),
      parentId: payload?.parentId ?? null,
      name: text(payload?.name, '分支名', NAME_MAX_CHARS),
      securityOverride: payload?.securityOverride ?? null
    })
  })

  ipcMain.handle(IPC.ENTRIES_CREATE, (_event, payload: CreateEntryPayload) => {
    const entry = repos().entries.create({
      primaryBranchId: text(payload?.primaryBranchId, '分支', 64),
      title: text(payload?.title, '标题', 200),
      bodyMd: typeof payload?.bodyMd === 'string' ? payload.bodyMd : '',
      security: payload?.security,
      roleIds: Array.isArray(payload?.roleIds) ? payload.roleIds : [],
      templateId: payload?.templateId ?? null,
      fields: payload?.fields
    })
    return entry
  })

  ipcMain.handle(IPC.ENTRIES_LIST, (_event, branchId: string) => {
    const id = text(branchId, 'branchId', 64), r = repos(), locked = isVaultLocked()
    return { items: r.entries.listByBranch(id, { limit: 100, visibleOnly: locked }),
      hasLocked: locked && r.entries.countByBranch(id) > r.entries.countByBranch(id, true) }
  })

  ipcMain.handle(IPC.ENTRIES_HISTORY_LIST, (_event, entryId: string) => {
    const id = text(entryId, 'entryId', 64)
    requireReadableEntry(id)
    return repos().entries.listHistory(id)
  })

  ipcMain.handle(IPC.ENTRIES_HISTORY_RESTORE, (_event, entryId: string, historyId: string) => {
    requireReadableEntry(text(entryId, 'entryId', 64))
    return repos().entries.restoreHistory(
      text(entryId, 'entryId', 64),
      text(historyId, 'historyId', 64)
    )
  })

  ipcMain.handle(IPC.ATTACHMENTS_LIST, (_event, entryId: string) => {
    const id = text(entryId, 'entryId', 64)
    requireReadableEntry(id)
    return repos().attachments.listByEntry(id)
  })

  /*
   * 读回附件字节（#12）。只接受 64 位小写十六进制的 sha256 ——
   * 路径由它拼出来，不校验就等于给渲染进程一个任意文件读取接口。
   * readContent 内部还会再校验一次（双保险）。
   */
  ipcMain.handle(IPC.ATTACHMENTS_BYTES, async (_event, sha256: string) => {
    const value = text(sha256, 'sha256', 64)
    if (isVaultLocked() && !repos().attachments.listBySha(value).some((item) => canReadEntry(item.entryId))) {
      throw new Error('附件不可用；保险库锁定时请先解锁')
    }
    const bytes = await readContent(attachmentsRoot, value)
    return bytes
  })

  ipcMain.handle(IPC.ATTACHMENTS_ADD, async (_event, payload: AddAttachmentPayload) => {
    const entryId = text(payload?.entryId, 'entryId', 64)
    requireReadableEntry(entryId)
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
    if (target === 'entry') requireReadableEntry(text(id, 'targetId', 64))
    repos().weights.touchVisit(target, text(id, 'targetId', 64))
  })

  // ── 分支树：重命名 / 移动 / 删除 / 热度 ──────────────────
  ipcMain.handle(IPC.BRANCHES_RENAME, (_event, payload: RenameBranchPayload) => {
    return repos().branches.update(text(payload?.branchId, 'branchId', 64), {
      name: text(payload?.name, '分支名', NAME_MAX_CHARS)
    })
  })

  ipcMain.handle(IPC.BRANCHES_MOVE, (_event, payload: MoveBranchPayload) => {
    return repos().branches.move(text(payload?.branchId, 'branchId', 64), payload?.parentId ?? null)
  })

  ipcMain.handle(IPC.BRANCHES_IMPACT, (_event, branchId: string) => {
    return repos().branches.impact(text(branchId, 'branchId', 64), { visibleOnly: isVaultLocked() })
  })

  ipcMain.handle(IPC.BRANCHES_REMOVE, (_event, branchId: string) => {
    repos().branches.remove(text(branchId, 'branchId', 64), { vaultLocked: isVaultLocked() })
  })

  ipcMain.handle(IPC.BRANCH_WEIGHTS, (_event, roleId: string) => {
    const r = repos()
    const requestedRoleId = text(roleId, 'roleId', 64)
    if (isVaultLocked()) return {}
    const weights: Record<string, number> = {}
    for (const branch of r.branches.listByRole(requestedRoleId)) {
      weights[branch.id] = r.weights.autoWeight('branch', branch.id)
    }
    return weights
  })

  // ── 旁支软引用 ──────────────────────────────────────────
  function toDetail(ref: RefWithWeight): RefDetail {
    return {
      id: ref.id,
      branchId: ref.branchId,
      branchName: repos().branches.get(ref.branchId)?.name ?? '(分支已删除)',
      note: ref.note,
      weightManual: ref.weightManual,
      weight: ref.weight,
      autoWeight: ref.autoWeight
    }
  }

  ipcMain.handle(IPC.REFS_ADD, (_event, payload: AddRefPayload) => {
    requireReadableEntry(text(payload?.entryId, 'entryId', 64))
    const weight = payload?.weightManual
    if (weight !== null && weight !== undefined && (typeof weight !== 'number' || weight < 0 || weight > 1)) {
      throw new Error('手填权重必须在 0–1 之间')
    }
    return toDetail(
      repos().refs.add({
        entryId: text(payload?.entryId, 'entryId', 64),
        branchId: text(payload?.branchId, 'branchId', 64),
        note: typeof payload?.note === 'string' && payload.note.trim() ? payload.note.trim() : null,
        weightManual: weight ?? null
      })
    )
  })

  ipcMain.handle(IPC.REFS_LIST, (_event, entryId: string) => {
    requireReadableEntry(text(entryId, 'entryId', 64))
    return repos()
      .refs.listByEntry(text(entryId, 'entryId', 64))
      .map(toDetail)
  })

  ipcMain.handle(IPC.REFS_BY_BRANCH, (_event, branchId: string) => {
    const r = repos(), locked = isVaultLocked()
    const refs = r.refs.listByBranch(text(branchId, 'branchId', 64))
    let hasLocked = false
    const items = refs.flatMap((ref) => {
      const entry = r.entries.get(ref.entryId)
      if (!entry) return []
      if (locked && isSensitiveLevel(entry.security)) {
        hasLocked = true
        return []
      }
      return [{ refId: ref.id, weight: ref.weight, note: ref.note, entry }]
    })
    return { items, hasLocked }
  })

  ipcMain.handle(IPC.REFS_REMOVE, (_event, refId: string) => {
    requireReadableRef(text(refId, 'refId', 64))
    repos().refs.softDelete(text(refId, 'refId', 64))
  })

  ipcMain.handle(IPC.REFS_SET_WEIGHT, (_event, payload: SetRefWeightPayload) => {
    requireReadableRef(text(payload?.refId, 'refId', 64))
    const weight = payload?.weightManual
    if (weight !== null && (typeof weight !== 'number' || Number.isNaN(weight) || weight < 0 || weight > 1)) {
      throw new Error('手填权重必须在 0–1 之间')
    }
    return toDetail(repos().refs.setWeight(text(payload?.refId, 'refId', 64), weight ?? null))
  })

  // ── 条目编辑 / 删除（S4 补上 S3 的遗留）──────────────
  ipcMain.handle(IPC.ENTRIES_UPDATE, (_event, payload: UpdateEntryPayload) => {
    requireReadableEntry(text(payload?.entryId, 'entryId', 64))
    return repos().entries.update(text(payload?.entryId, 'entryId', 64), {
      primaryBranchId: payload?.primaryBranchId === undefined ? undefined : text(payload.primaryBranchId, 'primaryBranchId', 64),
      title: payload?.title === undefined ? undefined : text(payload.title, '标题', 200),
      bodyMd: typeof payload?.bodyMd === 'string' ? payload.bodyMd : undefined,
      templateId: payload?.templateId,
      fields: payload?.fields,
      security: payload?.security,
      roleIds: Array.isArray(payload?.roleIds) ? payload.roleIds : undefined
    })
  })

  ipcMain.handle(IPC.ENTRIES_REMOVE, (_event, entryId: string) => {
    requireReadableEntry(text(entryId, 'entryId', 64))
    repos().entries.softDelete(text(entryId, 'entryId', 64))
  })

  // ── 模板与字段表 ──────────────────────────────────────
  ipcMain.handle(IPC.TEMPLATES_LIST, () => repos().templates.list())

  ipcMain.handle(IPC.TEMPLATES_CREATE, (_event, payload: CreateTemplatePayload) => {
    return repos().templates.create({
      name: text(payload?.name, '模板名', NAME_MAX_CHARS),
      fields: normalizeFields(payload?.fields)
    })
  })

  ipcMain.handle(IPC.TEMPLATES_UPDATE, (_event, payload: UpdateTemplatePayload) => {
    return repos().templates.update(text(payload?.templateId, 'templateId', 64), {
      name: payload?.name === undefined ? undefined : text(payload.name, '模板名', NAME_MAX_CHARS),
      fields: payload?.fields === undefined ? undefined : normalizeFields(payload.fields)
    })
  })

  ipcMain.handle(IPC.TEMPLATES_MERGE, (_event, payload: MergeTemplatePayload) => {
    repos().templates.merge(text(payload?.fromId, 'fromId', 64), text(payload?.toId, 'toId', 64))
  })

  ipcMain.handle(IPC.TEMPLATES_REMOVE, (_event, templateId: string) => {
    repos().templates.softDelete(text(templateId, 'templateId', 64))
  })
}
