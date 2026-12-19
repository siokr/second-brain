import { randomUUID } from 'node:crypto'
import type { AiStatus } from '../../shared/ai'
import type {
  QaDeliveryResult, QaLocatePayload, QaLocateResult, QaPreviewPayload, QaPreviewResult, QaSelection
} from '../../shared/qa'
import type { FetchLike } from '../ai/client'
import { requestQa } from '../ai/qa-transport'
import { chatEndpoint } from '../ai/endpoint'
import { QA_MAX_CHARS } from './qa-passage'
import { MAX_SOURCES } from './qa-evidence'

export interface QaSimulation {
  endpoint: string
  model: string
  question: string
  sources: QaSelection[]
}

export interface QaSendDeps {
  getAiStatus?: () => Promise<AiStatus>
  /** 仅主进程能选择传输方式。S27A 窗口不注入此依赖，仍只模拟。 */
  transport?: { readApiKey: () => Promise<string>; fetchImpl?: FetchLike; timeoutMs?: number }
  simulate?: (request: QaSimulation, signal: AbortSignal) => Promise<void>
}

interface Pending {
  id: string
  requestId: string
  provider: AiStatus['provider']
  body: QaSimulation
}

const stale = { ok: false, code: 'STALE' } as const
const unavailable = { ok: false, code: 'UNAVAILABLE' } as const

function copySelection(payload: QaPreviewPayload): QaPreviewPayload | null {
  if (!payload || Object.keys(payload).some(k => !['requestId', 'question', 'sources'].includes(k)) ||
      typeof payload.requestId !== 'string' || typeof payload.question !== 'string' || !payload.question.trim() ||
      !Array.isArray(payload.sources) || !payload.sources.length || payload.sources.length > MAX_SOURCES) return null
  const sources: QaSelection[] = []
  for (const item of payload.sources) {
    if (!item || Object.keys(item).some(k => k !== 'ref' && k !== 'text') ||
        typeof item.ref !== 'string' || sources.some(s => s.ref === item.ref) ||
        typeof item.text !== 'string' || !item.text.trim() || Array.from(item.text).length > QA_MAX_CHARS ||
        /[\uD800-\uDFFF]/u.test(item.text)) return null
    sources.push({ ref: item.ref, text: item.text })
  }
  return { requestId: payload.requestId, question: payload.question, sources }
}

function target(status?: AiStatus) {
  if (!status?.keyConfigured || !status.encryptionAvailable || !status.model.trim()) return null
  // 配置可能来自旧版本或手动编辑。拒绝带账号、查询参数或片段的地址，避免预览泄密。
  const url = new URL(status.baseUrl)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null
  return { provider: status.provider, model: status.model, endpoint: chatEndpoint(status.baseUrl) }
}

/** S27A 的默认出口只模拟交付，不读取密钥，不构造网络客户端。 */
async function localSimulation(_request: QaSimulation, _signal: AbortSignal): Promise<void> {}

export function createQaSend(deps: QaSendDeps, locate: (input: QaLocatePayload) => QaLocateResult) {
  let pending: Pending | null = null
  let generation = 0
  let running: AbortController | null = null

  function cancel(): void {
    generation++
    pending = null
    running?.abort()
    running = null
  }

  // 始终用来源表中的命中区间做核对，不能从同一篇笔记的其他位置任意取文。
  function matches(requestId: string, sources: QaSelection[]): boolean {
    return sources.every(({ ref, text }) => {
      const found = locate({ requestId, ref })
      return found.ok && found.bodyMd.slice(found.start, found.end).includes(text)
    })
  }

  async function preview(payload: QaPreviewPayload): Promise<QaPreviewResult> {
    cancel()
    const epoch = generation
    try {
      const input = copySelection(payload)
      if (!input) return { ok: false, code: 'INVALID' }
      const { requestId, question, sources } = input
      if (!matches(requestId, sources)) return stale
      const config = target(await deps.getAiStatus?.())
      if (epoch !== generation || !matches(requestId, sources)) return stale
      if (!config) return { ok: false, code: 'UNCONFIGURED' }
      const { provider, model, endpoint } = config
      const id = randomUUID()
      const body = { endpoint, model, question, sources }
      pending = { id, requestId, provider, body }
      return { ok: true, previewId: id, ...structuredClone(body) }
    } catch {
      return epoch === generation ? unavailable : stale
    }
  }

  async function confirm(previewId: string): Promise<QaDeliveryResult> {
    const current = pending
    if (!current || current.id !== previewId) return stale
    // 第一次 await 之前消费，双击、异常和重入都不能重放本次确认。
    pending = null
    const epoch = generation
    const { requestId, provider, body } = current
    const controller = new AbortController()
    running = controller
    try {
      if (!matches(requestId, body.sources)) return stale
      const config = target(await deps.getAiStatus?.())
      if (epoch !== generation || !config || config.endpoint !== body.endpoint ||
          config.model !== body.model || config.provider !== provider || !matches(requestId, body.sources)) return stale
      const transport = deps.transport
      if (transport) {
        const apiKey = await transport.readApiKey()
        if (epoch !== generation) return stale
        const latest = target(await deps.getAiStatus?.())
        if (epoch !== generation || latest?.endpoint !== body.endpoint || latest.model !== body.model ||
            latest.provider !== provider || !matches(requestId, current.body.sources)) return stale
        if (!apiKey.trim()) return { ok: false, code: 'UNCONFIGURED' }
        try {
          const answer = await requestQa(body, apiKey, controller.signal, transport.fetchImpl, transport.timeoutMs)
          if (epoch !== generation || !matches(requestId, current.body.sources)) return stale
          return { ok: true, simulated: false, answer }
        } catch (error) {
          if (epoch !== generation || !matches(requestId, current.body.sources)) return stale
          const code = error instanceof Error ? error.message : ''
          switch (code) {
            case 'TIMEOUT': case 'NETWORK': case 'CANCELLED': case 'INVALID_RESPONSE': case 'SERVICE':
              return { ok: false, code }
            default: return unavailable
          }
        }
      }
      await (deps.simulate ?? localSimulation)(structuredClone(body), controller.signal)
      if (epoch !== generation || !matches(requestId, body.sources)) return stale
      return { ok: true, simulated: true }
    } catch {
      return epoch === generation ? unavailable : stale
    } finally {
      if (running === controller) running = null
    }
  }

  return { preview, confirm, cancel }
}
