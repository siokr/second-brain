import { ipcMain } from 'electron'
import { IPC, type StatsSnapshot } from '../../shared/ipc'
import type { Repositories } from '../repos'

export interface StatsIpcOptions {
  getRepos: () => Repositories | null
  isVaultLocked: () => boolean
}

/**
 * 统计通道（S23C）：一个只读出口，按调用当时的保险库锁定状态取可见口径。
 *
 * D51 要求裁剪发生在主进程发数据之前，渲染层遮字不算。
 * 校验全部在仓储层，这里只做「库就绪 / 锁没锁」的分发。
 */
export function registerStatsIpc(options: StatsIpcOptions): void {
  ipcMain.handle(IPC.STATS_QUERY, (): StatsSnapshot => {
    const repos = options.getRepos()
    if (!repos) throw new Error('数据库未就绪，看看主进程日志里的 [db] 报错')
    return repos.stats.snapshot(options.isVaultLocked())
  })
}
