/**
 * 批量导入的单条处理与确认（S7）。
 *
 * - 文本类（txt/md/markdown/json）：读内容 → 走 S6 的 AI 提取，得到可编辑草稿
 * - 图片类（png/jpg/jpeg）：默认不解析（D19），按文件名起标题，确认时把文件挂成附件
 * - 每一步都回写任务文件，中断后可继续
 */
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { Entry, Role } from '../../shared/domain'
import type { ImportItem, ImportJob, ImportKind } from '../../shared/import'
import type { AiProposalDraft } from '../../shared/ai'
import type { Repositories } from '../repos'
import { saveContent } from '../storage/content-store'
import type { ChatClient } from '../ai/client'
import { branchOptions, extractProposal, MAX_INPUT_CHARS, type ExtractContext } from '../ai/extract'
import { applyDraft, assertAiAllowed } from '../ai/apply'

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.json'])
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg'])

export function classifyFile(filePath: string): ImportKind | null {
  const ext = extname(filePath).toLowerCase()
  if (IMAGE_EXT.has(ext)) return 'image'
  if (TEXT_EXT.has(ext)) return 'text'
  return null
}

export function titleFromFile(filePath: string): string {
  return basename(filePath, extname(filePath)).slice(0, 60) || '未命名'
}

export interface ImportDeps {
  repos: Repositories
  attachmentsRoot: string
  client: ChatClient
  roleId: string
}

function buildContext(repos: Repositories, roleId: string, currentBranchId: string | null): ExtractContext {
  return {
    branches: branchOptions(repos.branches.listByRole(roleId), roleId),
    templates: repos.templates.list(),
    roles: repos.roles.list(),
    currentBranchId
  }
}

function imageDraft(job: ImportJob, name: string): AiProposalDraft {
  return {
    title: titleFromFile(name),
    bodyMd: '',
    summary: '图片（未解析内容，文件作为附件）',
    security: 'public',
    roleIds: [job.roleId],
    branchId: job.branchId,
    newBranchName: null,
    newBranchParentId: null,
    templateId: null,
    newTemplate: null,
    fields: {}
  }
}

/** 处理一条：文本类调 AI，图片类直接出草稿 */
export async function processItem(deps: ImportDeps, job: ImportJob, itemId: string): Promise<ImportJob> {
  const item = job.items.find((candidate) => candidate.id === itemId)
  if (!item) throw new Error('任务里没有这一条')

  const repos = deps.repos
  const branch = job.branchId ? repos.branches.get(job.branchId) : null

  try {
    if (item.kind === 'image') {
      // 图片不解析，不碰云端；进加密分支也没问题
      item.draft = imageDraft(job, item.path)
      item.status = 'ready'
      item.error = null
      return job
    }

    if (branch) assertAiAllowed(branch.security, branch.name)

    const text = (await readFile(item.path, 'utf8')).slice(0, MAX_INPUT_CHARS)
    if (!text.trim()) throw new Error('文件是空的')

    item.status = 'processing'
    item.draft = await extractProposal({
      client: deps.client,
      context: buildContext(repos, job.roleId, job.branchId),
      text
    })
    item.status = 'ready'
    item.error = null
  } catch (err) {
    item.status = 'failed'
    item.error = err instanceof Error ? err.message : String(err)
  }

  return job
}

/**
 * 确认入库：逐条把草稿按普通条目创建流程写进去。
 * 图片额外把文件按内容寻址落盘并挂成附件。
 */
export async function confirmItems(
  deps: ImportDeps,
  job: ImportJob,
  itemIds: string[]
): Promise<{ created: number; failed: { name: string; error: string }[] }> {
  const wanted = new Set(itemIds)
  const failed: { name: string; error: string }[] = []
  let created = 0

  for (const item of job.items) {
    if (!wanted.has(item.id) || item.status !== 'ready' || !item.draft) continue
    try {
      const entry: Entry = applyDraft({ repos: deps.repos, roleId: job.roleId }, item.draft)

      if (item.kind === 'image') {
        const bytes = new Uint8Array(await readFile(item.path))
        const stored = await saveContent(deps.attachmentsRoot, bytes)
        deps.repos.attachments.add({
          entryId: entry.id,
          sha256: stored.sha256,
          filename: basename(item.path),
          mime: null,
          size: stored.size
        })
      }

      item.status = 'imported'
      item.error = null
      created += 1
    } catch (err) {
      item.status = 'failed'
      item.error = err instanceof Error ? err.message : String(err)
      failed.push({ name: item.name, error: item.error })
    }
  }

  return { created, failed }
}

/** 新建任务：只收支持的后缀，其余直接标记失败，免得中途才发现 */
export function buildJob(input: {
  id: string
  paths: string[]
  roleId: string
  branchId: string | null
}): ImportJob {
  const items: ImportItem[] = input.paths.map((filePath, index) => {
    const kind = classifyFile(filePath)
    return {
      id: `${input.id}-${index}`,
      path: filePath,
      name: basename(filePath),
      kind: kind ?? 'text',
      status: kind ? 'pending' : 'failed',
      error: kind ? null : '不支持的文件类型（支持 txt / md / markdown / json / png / jpg / jpeg）',
      draft: null,
      selected: Boolean(kind)
    }
  })

  return {
    id: input.id,
    createdAt: Date.now(),
    roleId: input.roleId,
    branchId: input.branchId,
    items
  }
}

/** 给界面用的角色名（只是提示，不参与逻辑） */
export function roleNameOf(roles: Role[], roleId: string): string {
  return roles.find((role) => role.id === roleId)?.name ?? ''
}
