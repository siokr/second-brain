/**
 * AI 相关 IPC（S6）：状态 / 存配置 / 提取 / 确认入库。
 *
 * 两条硬边界（D30）：
 * 1. 敏感分支（encrypted / strict）不发起云端调用；
 * 2. 提取结果只返回草稿，入库必须再走一次 AI_APPLY（用户点确认）。
 */
import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc'
import type { AiConfig } from '../../shared/ai'
import type { ApplyPayload, ExtractPayload, ExtractResult, SaveAiConfigPayload } from '../../shared/ai'
import type { Repositories } from '../repos'
import type { AiConfigStore } from '../ai/config'
import { createChatClient, type ChatClient } from '../ai/client'
import { branchOptions, extractProposal, MAX_INPUT_CHARS, type ExtractContext } from '../ai/extract'
import { applyDraft, assertAiAllowed } from '../ai/apply'

export interface AiIpcOptions {
  getRepos: () => Repositories | null
  store: AiConfigStore
  /** 测试注入用；缺省走真实 fetch */
  createClient?: (config: AiConfig, apiKey: string) => ChatClient
}

export function registerAiIpc(options: AiIpcOptions): void {
  const { getRepos, store } = options
  const makeClient = options.createClient ?? ((config, key) => createChatClient(config, key))

  const repos = (): Repositories => {
    const current = getRepos()
    if (!current) throw new Error('数据库未就绪，看看主进程日志里的 [db] 报错')
    return current
  }

  ipcMain.handle(IPC.AI_STATUS, () => store.status())

  ipcMain.handle(IPC.AI_SAVE_CONFIG, (_event, payload: SaveAiConfigPayload) => {
    if (payload?.apiKey !== undefined && typeof payload.apiKey !== 'string') {
      throw new Error('apiKey 必须是字符串')
    }
    return store.save({
      provider: payload?.provider,
      baseUrl: payload?.baseUrl,
      model: payload?.model,
      apiKey: payload?.apiKey?.trim() || undefined
    })
  })

  ipcMain.handle(IPC.AI_EXTRACT, async (_event, payload: ExtractPayload): Promise<ExtractResult> => {
    const text = typeof payload?.text === 'string' ? payload.text.trim() : ''
    if (!text) throw new Error('先贴一段文字')
    if (text.length > MAX_INPUT_CHARS) throw new Error(`一次最多 ${MAX_INPUT_CHARS} 字`)

    const roleId = typeof payload?.roleId === 'string' ? payload.roleId : ''
    if (!roleId) throw new Error('先选一个角色')

    const r = repos()
    const currentBranchId = payload?.branchId ?? null
    if (currentBranchId) {
      const branch = r.branches.get(currentBranchId)
      if (!branch) throw new Error('当前分支不存在')
      try {
        assertAiAllowed(branch.security, branch.name)
      } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : String(err) }
      }
    }

    const config = await store.status()
    if (!config.keyConfigured) {
      return { ok: false, reason: '还没有配置 API key，去左下角设置里填' }
    }
    const apiKey = await store.readApiKey()

    const context: ExtractContext = {
      branches: branchOptions(r.branches.listByRole(roleId), roleId),
      templates: r.templates.list(),
      roles: r.roles.list(),
      currentBranchId
    }

    const draft = await extractProposal({ client: makeClient(config, apiKey), context, text })

    // AI 可能低估密级：目标分支更严格时，草稿密级抬到分支水平，避免确认时才报错
    if (draft.branchId) {
      const branch = r.branches.get(draft.branchId)
      if (branch) {
        draft.security =
          draft.security === 'strict' || branch.security === 'strict'
            ? 'strict'
            : draft.security === 'encrypted' || branch.security === 'encrypted'
              ? 'encrypted'
              : draft.security
      }
    }

    return { ok: true, draft }
  })

  ipcMain.handle(IPC.AI_APPLY, (_event, payload: ApplyPayload) => {
    const draft = payload?.draft
    if (!draft || typeof draft !== 'object') throw new Error('没有可确认的草稿')
    const roleId = typeof payload?.roleId === 'string' ? payload.roleId : ''
    if (!roleId) throw new Error('先选一个角色')
    return applyDraft({ repos: repos(), roleId }, draft)
  })
}
