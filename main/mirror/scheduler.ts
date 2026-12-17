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
  /** 当前保险库是否锁着。锁定状态变了，上次结果就不作数（D51）。 */
  isLocked?: () => boolean
  onSynced?: (result: MirrorSyncResult) => void
}

let runtime: MirrorRuntime | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let chain: Promise<unknown> = Promise.resolve()
let lastResult: MirrorSyncResult | null = null
/** 上次同步时保险库锁没锁；`null` = 不知道（没配 isLocked） */
let lastLocked: boolean | null = null

export function configureMirror(next: MirrorRuntime): void {
  runtime = next
}

export function lastMirrorResult(): MirrorSyncResult | null {
  return lastResult
}

/**
 * 给 `mirror:status` 用的结果：锁定状态与上次同步时不同就重算一次。
 *
 * 为什么要重算：`syncMirror` 读的是 hydrate 之后的条目，锁着时内容读不出来会
 * 带上 `locked`。缓存不清就会在解锁后继续显示锁着时的数字（D51 要求缓存必须在
 * 锁定、解锁时重取）。
 */
export async function mirrorStatusResult(isLocked?: () => boolean): Promise<MirrorSyncResult | null> {
  const locked = isLocked ? isLocked() : null
  if (lastResult && (isLocked === undefined || locked === lastLocked)) return lastResult
  return syncNow()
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
    lastLocked = runtime.isLocked ? runtime.isLocked() : null
    runtime.onSynced?.(result)
    return result
  } catch (err) {
    console.error('[mirror] 同步失败', err)
    return null
  }
}
