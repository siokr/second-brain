/**
 * 关系视图 IPC（S12）。
 *
 * 只读、无参数。坐标已经在 `main/graph` 里算好，这里只做
 * 「仓储没打开 → 说清楚」和「抛错 → 说人话」两件事。
 *
 * 为什么把 LAYOUT 常量也送过去：节点高度决定 SVG 里框的高度，
 * 两边各写一个 34 迟早不同步（改一处忘另一处，图就会溢出画布）。
 */
import { ipcMain } from 'electron'
import { IPC, type GraphOutcome } from '../../shared/ipc'
import { buildGraph } from '../graph/index'
import { LAYOUT } from '../graph/layout'
import type { Repositories } from '../repos'

export interface GraphIpcOptions {
  getRepos: () => Repositories | null
  isVaultLocked: () => boolean
}

export function registerGraphIpc(options: GraphIpcOptions): void {
  ipcMain.handle(IPC.GRAPH_LAYOUT, async (): Promise<GraphOutcome> => {
    const repos = options.getRepos()
    if (!repos) {
      return { ok: false, code: 'INTERNAL', message: '数据库还没打开。', hint: '稍后重试。' }
    }

    try {
      const data = buildGraph({ repos, vaultLocked: options.isVaultLocked() })
      return {
        ok: true,
        nodes: data.layout.nodes,
        edges: data.layout.edges,
        bounds: data.layout.bounds,
        nodeHeight: LAYOUT.nodeHeight,
        vaultLocked: data.vaultLocked,
        lockedBranches: data.lockedBranches,
        skippedRefs: data.layout.skippedRefs,
        message: data.message
      }
    } catch (err) {
      return {
        ok: false,
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : '关系图生成失败。',
        hint: '如果反复失败，先在「保险库」里做一次备份，再重启应用。'
      }
    }
  })
}
