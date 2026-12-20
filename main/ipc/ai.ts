/**
 * AI 相关 IPC（S6）：状态 / 存配置 / 提取 / 确认入库。
 *
 * 两条硬边界（D30）：
 * 1. 敏感分支（encrypted / strict）不发起云端调用；
 * 2. 提取结果只返回草稿，入库必须再走一次 AI_APPLY（用户点确认）。
 */
import { createConnectionTest } from '../ai/connection'
import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc'
import type { AiConfig } from '../../shared/ai'
import type {
  ApplyPayload,
  ApplyTreePayload,
  ApplyTreeResult,
  ExtractPayload,
  ExtractResult,
  SaveAiConfigPayload,
  SuggestTreePayload,
  SuggestTreeResult
} from '../../shared/ai'
import type { Repositories } from '../repos'
import type { AiConfigStore } from '../ai/config'
import { createChatClient, type ChatClient } from '../ai/client'
import { branchOptions, extractProposal, MAX_INPUT_CHARS, type ExtractContext } from '../ai/extract'
import { assertTreeShape, suggestTree, TREE_TEMPLATES } from '../ai/tree'
import { applyDraft, assertAiAllowed, elevateSecurity } from '../ai/apply'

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

  const connection = createConnectionTest(store)
  ipcMain.handle(IPC.AI_TEST_CONNECTION, event =>
    event.senderFrame === event.sender.mainFrame ? connection.test() : 'unsupported')
  ipcMain.handle(IPC.AI_STATUS, () => store.status())

  ipcMain.handle(IPC.AI_SAVE_CONFIG, (_event, payload: SaveAiConfigPayload) => {
    if (payload?.apiKey !== undefined && typeof payload.apiKey !== 'string') {
      throw new Error('apiKey 必须是字符串')
    }
    connection.invalidate()
    return store.save({
      provider: payload?.provider,
      baseUrl: payload?.baseUrl,
      model: payload?.model,
      apiKey: payload?.apiKey?.trim() || undefined
    }).finally(connection.invalidate)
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
      if (branch) draft.security = elevateSecurity(draft.security, branch.security)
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

  /**
   * 建议分支树（S13）。**只出草稿，不落库。**
   *
   * AI 用不了的时候不是死路：返回 `ok:false` 时把三套起步模板一起带回去，
   * 界面可以直接把它们丢进同一个可编辑的树里。
   */
  ipcMain.handle(
    IPC.AI_SUGGEST_TREE,
    async (_event, payload: SuggestTreePayload): Promise<SuggestTreeResult> => {
      const roleId = typeof payload?.roleId === 'string' ? payload.roleId : ''
      if (!roleId) throw new Error('先选一个角色')
      const role = repos().roles.get(roleId)
      if (!role) throw new Error('角色不存在（可能刚被删了）')

      const hint = typeof payload?.hint === 'string' ? payload.hint.slice(0, 300) : ''

      const config = await store.status()
      if (!config.keyConfigured) {
        return {
          ok: false,
          code: 'NO_KEY',
          reason: '还没有配置 API key。可以去左下角设置里填，或者先用一个起步模板改。',
          templates: [...TREE_TEMPLATES]
        }
      }

      try {
        const apiKey = await store.readApiKey()
        const suggestion = await suggestTree({
          client: makeClient(config, apiKey),
          roleName: role.name,
          hint
        })
        return { ok: true, tree: suggestion.tree, source: 'ai', notes: suggestion.notes }
      } catch (err) {
        /* 调失败也要给模板：用户此刻的诉求是"把这个角色建起来"，
         * 不是"排查我的 API key"。报错照说，但不挡住他继续。 */
        return {
          ok: false,
          code: 'FAILED',
          reason: err instanceof Error ? err.message : String(err),
          templates: [...TREE_TEMPLATES]
        }
      }
    }
  )

  /**
   * 用户改完、点确认之后入库（S13）。
   *
   * 传回来的是渲染进程给的树，**必须重新校验**——界面上那棵树只是我们画的，
   * 不代表从桥上传过来的东西是合法的。
   */
  ipcMain.handle(IPC.TREE_APPLY, (_event, payload: ApplyTreePayload): ApplyTreeResult => {
    const roleId = typeof payload?.roleId === 'string' ? payload.roleId : ''
    if (!roleId) throw new Error('先选一个角色')
    const r = repos()
    if (!r.roles.get(roleId)) throw new Error('角色不存在（可能刚被删了）')

    const tree = assertTreeShape(payload?.tree)
    const created = r.branches.createTree({ roleId, roots: tree })
    return { ok: true, created: created.length, firstBranchId: created[0]?.id ?? null }
  })
}
