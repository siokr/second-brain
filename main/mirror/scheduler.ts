/**
 * 镜像同步的调度（S5）：数据变更去抖 2 秒再写盘，避免频繁写。
 * 全局单例，由 main/index.ts 初始化；IPC 层只管调用 scheduleMirrorSync()。
 */
import type { Repositories } from '../repos'
import { syncMirror, type MirrorSyncResult } from './sync'

export interface MirrorRuntime {
  getRepos: () => Repositories | null
  attachmentsRoot: string
  getRoot: () => Promise<string>
  onSynced?: (result: MirrorSyncResult) => void
}

let runtime: MirrorRuntime | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let chain: Promise<unknown> = Promise.resolve()
let lastResult: MirrorSyncResult | null = null

export function configureMirror(next: MirrorRuntime): void {
  runtime = next
}

export function lastMirrorResult(): MirrorSyncResult | null {
  return lastResult
}

/** 数据变了就调它；2 秒内的多次变更会合并成一次同步 */
export function scheduleMirrorSync(delayMs = 2000): void {
  if (!runtime) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void runNow()
  }, delayMs)
}

export function syncNow(): Promise<MirrorSyncResult | null> {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  const next = chain.then(doSync, doSync)
  chain = next.catch(() => undefined)
  return next
}

async function runNow(): Promise<void> {
  const next = chain.then(doSync, doSync)
  chain = next.catch(() => undefined)
  await next
}

async function doSync(): Promise<MirrorSyncResult | null> {
  if (!runtime) return null
  const repos = runtime.getRepos()
  if (!repos) return null
  const root = await runtime.getRoot()

  try {
    const result = await syncMirror(repos, root, runtime.attachmentsRoot)
    lastResult = result
    runtime.onSynced?.(result)
    return result
  } catch (err) {
    console.error('[mirror] 同步失败', err)
    return null
  }
}
