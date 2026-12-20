import { DEEPSEEK_BASE, type AiConnectionCode } from '../../shared/ai'
import type { AiConfigStore } from './config'
import { chatEndpoint, isDeepSeekEndpoint } from './endpoint'

/** 与聊天分开。只读当前配置，绝不将服务响应、错误原文或凭据返回给渲染进程。 */
export function createConnectionTest(
  store: Pick<AiConfigStore, 'status' | 'readApiKey'>,
  send: typeof fetch = fetch,
  timeoutMs = 10_000
) {
  let running: AbortController | undefined
  const invalidate = () => running?.abort()

  async function test(): Promise<AiConnectionCode> {
    if (running) return 'busy'
    const controller = new AbortController()
    running = controller
    const { signal } = controller
    const timer = setTimeout(() => controller.abort('timeout'), timeoutMs)
    let failure: AiConnectionCode = 'unreadable'
    try {
      const status = await store.status()
      if (status.provider !== 'deepseek' || !isDeepSeekEndpoint(chatEndpoint(status.baseUrl))) return 'unsupported'
      if (!status.keyConfigured) return 'missing'
      if (!status.encryptionAvailable) return 'unreadable'
      signal.throwIfAborted()
      const key = await store.readApiKey()
      signal.throwIfAborted()
      if (!key.trim()) return 'missing'
      failure = 'network'
      const response = await send(DEEPSEEK_BASE + '/models', {
        method: 'GET', redirect: 'error', credentials: 'omit', signal,
        headers: { authorization: 'Bearer ' + key }
      })
      signal.throwIfAborted()
      if (!response.ok || response.redirected) {
        void response.body?.cancel().catch(() => {})
        if (response.status === 401) return 'auth'
        if (response.status === 403) return 'forbidden'
        if (response.status === 429) return 'rate'
        return 'service'
      }
      failure = 'invalid'
      const result = await response.json() as { data?: unknown } | null
      signal.throwIfAborted()
      if (!Array.isArray(result?.data) || !result.data.every((m: { id?: unknown }) => typeof m?.id === 'string')) return 'invalid'
      return result.data.some((m: { id: string }) => m.id === status.model) ? 'ok' : 'model'
    } catch {
      if (signal.aborted) return signal.reason === 'timeout' ? 'timeout' : 'stale'
      return failure
    } finally {
      clearTimeout(timer)
      running = undefined
    }
  }
  return { test, invalidate }
}
