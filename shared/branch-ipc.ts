/**
 * 分支删除影响（`data:branches:impact`）。
 *
 * 锁定时 `entries` / `sideRefs` 只统计可见（public / shared）条目，`visibleOnly` 标明这点；
 * `hasLocked` 只给布尔，不报被隐藏的数量——D51。
 * `childBranches` 是明文分支结构，锁定不改变它。
 */
export interface BranchImpact {
  childBranches: number
  entries: number
  sideRefs: number
  visibleOnly: boolean
  hasLocked: boolean
}
