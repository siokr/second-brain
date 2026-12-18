/**
 * 检索 IPC（S11 关键词 / S24 本地语义）：只登记通道并转发。
 *
 * 结果里带 `complete` 布尔：界面必须能显示「结果不完整，解锁后重试」。
 * D51：只传布尔，不传跳过的分支数 / 条目数——那些数能反推加密分支规模。
 * 分发与失败映射在 `main/search/request.ts`（不 import electron，验收可直接测）。
 */
import { ipcMain } from 'electron'
import { IPC } from '../../shared/ipc'
import type { SearchOutcome, SearchPayload } from '../../shared/search-ipc'
import { executeSearchRequest, type SearchRequestDeps } from '../search/request'

export type SearchIpcOptions = SearchRequestDeps

export function registerSearchIpc(options: SearchIpcOptions): void {
  ipcMain.handle(
    IPC.SEARCH_RUN,
    (_e, payload: SearchPayload): Promise<SearchOutcome> => executeSearchRequest(options, payload)
  )
}
