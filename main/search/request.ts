/**
 * 检索请求分发（S24）：IPC handler 只负责注册通道，真正的 mode 分发与失败映射在这里。
 * 不 import electron，验收脚本可以直接调用它来钉住 IPC 的核心行为。
 */
import type { SearchOutcome, SearchPayload } from '../../shared/search-ipc'
import type { Database } from '../db/database'
import type { Repositories } from '../repos'
import { search, type FieldFilter } from './index'
import { semanticSearch } from './semantic'
import { semanticFailure } from './failure'
import type { SemanticEmbedder } from './local-embedder'

export interface SearchRequestDeps {
  getRepos: () => Repositories | null
  isVaultLocked: () => boolean
  getDb: () => Database | null
  lockEpoch: () => number
  getEmbedder: () => SemanticEmbedder
}

const DB_NOT_READY: SearchOutcome = { ok: false, code: 'INTERNAL', message: '数据库还没打开。', hint: '稍后重试。' }

export async function executeSearchRequest(deps: SearchRequestDeps, payload: SearchPayload): Promise<SearchOutcome> {
  const repos = deps.getRepos()
  if (!repos) return DB_NOT_READY

  const input = payload ?? { query: '' }
  const mode = input.mode === 'semantic' ? 'semantic' : 'keyword'

  try {
    if (mode === 'semantic') {
      const db = deps.getDb()
      if (!db) return DB_NOT_READY
      const epoch = deps.lockEpoch()
      const vaultLocked = deps.isVaultLocked()
      const checkSession = () => {
        if (deps.getDb() !== db || epoch !== deps.lockEpoch() || vaultLocked !== deps.isVaultLocked()) {
          throw new Error('保险库状态已变化，请重新搜索。')
        }
      }
      const result = await semanticSearch({
        repos,
        db,
        embedder: deps.getEmbedder(),
        vaultLocked,
        checkSession,
        query: input.query ?? '',
        /* 字段筛选只用于关键词模式；语义模式只看查询文本 */
        ...(input.limit ? { limit: input.limit } : {}),
        ...(input.branchIds ? { branchIds: input.branchIds } : {})
      })
      checkSession()
      return { ok: true, ...result }
    }

    const result = search({
      repos,
      vaultLocked: deps.isVaultLocked(),
      query: input.query ?? '',
      fieldFilters: (input.fieldFilters ?? []) as FieldFilter[],
      ...(input.limit ? { limit: input.limit } : {}),
      ...(input.branchIds ? { branchIds: input.branchIds } : {})
    })
    return { ok: true, ...result }
  } catch (err) {
    /* 本地模型加载/下载/推理失败：明确的「语义索引尚未就绪」+ 首次联网下载约 23MB 的提示 */
    const semanticError = semanticFailure(err)
    if (semanticError) return semanticError
    return {
      ok: false,
      code: 'INTERNAL',
      message: err instanceof Error ? err.message : '搜索失败。',
      hint:
        mode === 'semantic'
          ? '可以先用关键词模式搜索；如果反复失败，先备份数据库。'
          : '换个关键词试试；如果反复失败，先备份数据库。'
    }
  }
}
