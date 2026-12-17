/**
 * 检索 IPC（S11）。
 *
 * 结果里带 `complete` 布尔：界面必须能显示「结果不完整，解锁后重试」。
 * 这是导出那条原则的第三次应用。
 *
 * D51：只传布尔，不传跳过的分支数 / 条目数——那些数能反推加密分支规模。
 */
import { ipcMain } from 'electron'
import { IPC, type SearchPayload, type SearchOutcome } from '../../shared/ipc'
import { search, type FieldFilter } from '../search/index'
import type { Repositories } from '../repos'

export interface SearchIpcOptions {
  getRepos: () => Repositories | null
  isVaultLocked: () => boolean
}

export function registerSearchIpc(options: SearchIpcOptions): void {
  ipcMain.handle(IPC.SEARCH_RUN, async (_e, payload: SearchPayload): Promise<SearchOutcome> => {
    const repos = options.getRepos()
    if (!repos) {
      return { ok: false, code: 'INTERNAL', message: '数据库还没打开。', hint: '稍后重试。' }
    }

    try {
      const result = search({
        repos,
        vaultLocked: options.isVaultLocked(),
        query: payload.query ?? '',
        fieldFilters: (payload.fieldFilters ?? []) as FieldFilter[],
        ...(payload.limit ? { limit: payload.limit } : {}),
        ...(payload.branchIds ? { branchIds: payload.branchIds } : {})
      })
      return { ok: true, ...result }
    } catch (err) {
      return {
        ok: false,
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : '搜索失败。',
        hint: '换个关键词试试；如果反复失败，先备份数据库。'
      }
    }
  })
}
