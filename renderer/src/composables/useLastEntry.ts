/**
 * 「每个分支上次看的是哪一条」（用户反馈 #4：切角色/切分支时编辑器转空白，或恢复上次查看）。
 *
 * 切走再切回来时自动打开上次那条，而不是面对一个空编辑器——
 * 用户切分支多半是去对照两条记忆，切回来还要重新点一次列表是白费动作。
 *
 * ## 为什么记 localStorage 而不是库
 *
 * 这是「导航位置」，不是记忆内容。跟 `weight_stat.last_visit_at` 的区别：
 * 那边记的是「这个分支最近被访问过」（热度用），这里记的是
 * 「上次看的是哪一条」（界面用）。前者要参与权重计算，后者不该参与。
 *
 * ## 为什么要处理「记着的条目找不到了」
 *
 * 条目的三种消失方式：被删了、被移到别的分支、超过一页没加载出来。
 * 任何一种下都不能留个坏 id —— 否则每次切回这个分支都会白跑一次
 * 查不到结果的流程。所以查不到就顺手清掉。
 */
import { ref } from 'vue'

const KEY = 'second-brain:last-entry-by-branch'

export function readLastEntryMap(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [branchId, entryId] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof branchId === 'string' && typeof entryId === 'string') out[branchId] = entryId
    }
    return out
  } catch {
    /* 存坏了就当作没记过，不影响使用 */
    return {}
  }
}

export function rememberLastEntry(branchId: string, entryId: string | null): void {
  if (!branchId) return
  const map = readLastEntryMap()
  if (entryId) map[branchId] = entryId
  else delete map[branchId]
  try {
    window.localStorage.setItem(KEY, JSON.stringify(map))
  } catch {
    /* 存不下只影响「切回来能不能自动打开」，不影响数据 */
  }
}

/** 取了就清掉：一次性读取，避免组件里到处直接读 localStorage */
export function useLastEntry() {
  const lastEntryId = ref<string | null>(null)

  function recall(branchId: string): string | null {
    lastEntryId.value = readLastEntryMap()[branchId] ?? null
    return lastEntryId.value
  }

  function forget(branchId: string): void {
    rememberLastEntry(branchId, null)
    lastEntryId.value = null
  }

  return { lastEntryId, recall, forget }
}
