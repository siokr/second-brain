/**
 * 把「可编辑草稿」落库（S6）。
 *
 * 铁律（AGENTS §6）：AI 的产出永不直接入库 —— 只有用户点了确认，
 * 才会走到这里；这里做的事就是把草稿按普通条目的创建流程写进去。
 */
import { SECURITY_RANK, isSensitiveLevel, type Entry, type SecurityLevel } from '../../shared/domain'
import type { AiProposalDraft } from '../../shared/ai'
import type { Repositories } from '../repos'

export interface ApplyContext {
  repos: Repositories
  roleId: string
}

/** 敏感分支（encrypted / strict）不接收 AI 结果，也不该发起云端调用 */
export function assertAiAllowed(level: SecurityLevel, branchName: string): void {
  if (isSensitiveLevel(level)) {
    throw new Error(`「${branchName}」是加密/严密分支，不调用云端 AI，也不接收 AI 结果，请手动录入`)
  }
}

/** AI 可能低估密级：目标分支更严格时，条目密级跟着抬到分支的水平 */
export function elevateSecurity(level: SecurityLevel, branchLevel: SecurityLevel): SecurityLevel {
  return SECURITY_RANK[level] >= SECURITY_RANK[branchLevel] ? level : branchLevel
}

export function applyDraft(context: ApplyContext, draft: AiProposalDraft): Entry {
  const { repos, roleId } = context

  let branchId = draft.branchId
  if (!branchId) {
    const name = draft.newBranchName?.trim()
    if (!name) throw new Error('草稿里没有目标分支')
    branchId = repos.branches.create({
      roleId,
      name,
      parentId: draft.newBranchParentId ?? null
    }).id
  }

  const branch = repos.branches.get(branchId)
  if (!branch) throw new Error('目标分支不存在')
  assertAiAllowed(branch.security, branch.name)

  let templateId = draft.templateId
  if (!templateId && draft.newTemplate) {
    templateId = repos.templates.create({
      name: draft.newTemplate.name,
      fields: draft.newTemplate.fields
    }).id
  }

  const title = draft.title.trim()
  if (!title) throw new Error('标题不能为空')

  return repos.entries.create({
    primaryBranchId: branchId,
    title,
    bodyMd: draft.bodyMd,
    templateId,
    fields: draft.fields,
    roleIds: draft.roleIds,
    security: elevateSecurity(draft.security, branch.security)
  })
}
