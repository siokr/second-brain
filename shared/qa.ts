/** S26B 问答只读接口。角色由工作台切换事件同步，检索不接受授权参数。 */
export interface QaSearchPayload {
  query: string
  branchIds: string[]
  includeDescendants?: boolean
}

export interface QaLocatePayload {
  requestId: string
  ref: string
}

export interface QaCandidate {
  ref: string
  title: string
  text: string
  truncated: boolean
}

export type QaFailure = { ok: false; code: 'UNAVAILABLE' | 'INVALID' | 'STALE' }
export type QaSearchResult = QaFailure | { ok: true; requestId: string; candidates: QaCandidate[] }
/** start/end 是原始 Markdown 中的 UTF-16 区间，左闭右开。只读显示，不解析附件。 */
export type QaLocateResult = QaFailure | {
  ok: true
  title: string
  bodyMd: string
  start: number
  end: number
}
