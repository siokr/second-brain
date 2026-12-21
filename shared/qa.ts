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
  /** 仅语义补充流程标注命中方式，不进入发送内容。 */
  match?: 'keyword' | 'semantic'
  ref: string
  title: string
  text: string
  truncated: boolean
}

export type QaFailure = { ok: false; code: 'UNAVAILABLE' | 'INVALID' | 'STALE' }
export type QaSearchResult = QaFailure | { ok: true; requestId: string; candidates: QaCandidate[]; semanticUnavailable?: true }
/** start/end 是原始 Markdown 中的 UTF-16 区间，左闭右开。只读显示，不解析附件。 */
export type QaLocateResult = QaFailure | {
  ok: true
  title: string
  bodyMd: string
  start: number
  end: number
}

export const QA_LOCAL_IPC = { HYBRID: 'qa:hybrid', DOWNLOAD: 'qa:download' } as const

/** S27A 只核对本机模拟请求。选择范围必须是本次来源中连续的原文。 */
export const QA_SEND_IPC = {
  PREVIEW: 'qa:preview',
  CONFIRM: 'qa:confirm',
  CANCEL: 'qa:cancel'
} as const

export interface QaSelection {
  ref: string
  text: string
}
export interface QaPreviewPayload {
  requestId: string
  question: string
  sources: QaSelection[]
}
export type QaSendFailure = { ok: false; code: 'INVALID' | 'STALE' | 'UNCONFIGURED' | 'UNAVAILABLE' }
export type QaPreviewResult = QaSendFailure | {
  ok: true
  previewId: string
  question: string
  sources: QaSelection[]
  endpoint: string
  model: string
}
export type QaConfirmResult = QaSendFailure | { ok: true; simulated: true }
export type QaDeliveryResult = QaConfirmResult
  | { ok: false; code: 'TIMEOUT' | 'NETWORK' | 'CANCELLED' | 'INVALID_RESPONSE' | 'SERVICE' }
  | { ok: true; simulated: false; answer: QaAnswer }
export interface QaSendBridge {
  qaPreview(payload: QaPreviewPayload): Promise<QaPreviewResult>
  qaConfirm(previewId: string): Promise<QaDeliveryResult>
  qaCancel(): void
}

export interface QaUsage {
  input: number
  output: number
  total: number
  cache?: { hit: number; miss: number }
}

/** 用量只取自服务响应外层，来源定位仍由主进程负责。 */
export type QaAnswer = { usage?: QaUsage } & (
  | { status: 'answered'; claims: { text: string; refs: string[] }[] }
  | { status: 'insufficient'; claims: [] }
)
