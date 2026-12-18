/**
 * S23C 统计查询的过桥契约（`stats:query`）。
 *
 * 口径见 `docs/decisions-m2-statistics.md` 的 D50 / D51：
 * - 统计的是「现存条目按录入月分布」，不是历史每月新增或当时存量；
 * - 月份固定北京时间（`Asia/Shanghai`）；
 * - 锁定时 `visibleOnly` 为真，所有数字只覆盖 public / shared 条目，
 *   `hasHidden` 只给布尔，不报被隐藏的数量。
 */

/** 一个录入月分组的条数。`month` 是北京时间 `YYYY-MM`。 */
export interface MonthBucket {
  month: string
  count: number
}

/** 一个角色的条目占比。 */
export interface RoleSlice {
  roleId: string
  roleName: string
  count: number
}

/** 一个分支的条目数（按分支的主条目，不含旁支引用）。 */
export interface BranchHeat {
  branchId: string
  branchName: string
  roleId: string
  count: number
}

/** 一次统计查询的全部结果。纯只读，不写库、不调云端。 */
export interface StatsSnapshot {
  /** 现存条目总数，按条目 ID 去重。 */
  totalEntries: number
  /** 现存条目按录入月分布，月份升序。 */
  byMonth: MonthBucket[]
  /** 按月分布覆盖到的月份数。 */
  monthSpan: number
  /** 角色占比，按条数降序；无条目的角色省略。 */
  byRole: RoleSlice[]
  /** 分支热度，按条数降序；无条目的分支省略。 */
  byBranch: BranchHeat[]
  /** 为真时所有数字仅覆盖可见条目（D51）。 */
  visibleOnly: boolean
  /** 锁定态下是否存在被隐藏的敏感条目。只给布尔，不报数量。 */
  hasHidden: boolean
  /** 统计范围说明，界面直接展示，避免把可见数读成全库总数。 */
  scope: string
}
