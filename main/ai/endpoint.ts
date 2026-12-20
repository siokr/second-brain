import { DEEPSEEK_BASE, DEEPSEEK_FLASH } from '../../shared/ai'

/** 预览与请求共用同一目标地址。 */
export function chatEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`
}

// 仅匹配官方 Chat Completions，避免向代理、兼容服务或其他模型追加专属参数。
export function isDeepSeekEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint)
    return url.origin === DEEPSEEK_BASE && !url.username && !url.password && !url.search && !url.hash &&
      (url.pathname === '/chat/completions' || url.pathname === '/v1/chat/completions')
  } catch {
    return false
  }
}

export function flashOptions(endpoint: string, model: string, purpose: 'qa' | 'draft') {
  if (model !== DEEPSEEK_FLASH || !isDeepSeekEndpoint(endpoint)) return {}
  return { thinking: { type: 'disabled' }, max_tokens: purpose === 'qa' ? 1024 : 8192 }
}
