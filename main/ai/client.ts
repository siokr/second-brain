/**
 * OpenAI 兼容的 chat completions 客户端（S6）。
 * 只做一件事：把 messages 发出去、把 content 拿回来。
 * key 只在内存里出现，不进日志、不进错误信息。
 */
import { chatEndpoint, flashOptions } from './endpoint'
import type { AiConfig } from '../../shared/ai'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatClient {
  complete(messages: ChatMessage[]): Promise<string>
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export function createChatClient(
  config: AiConfig,
  apiKey: string,
  fetchImpl: FetchLike = fetch as unknown as FetchLike
): ChatClient {
  return {
    async complete(messages: ChatMessage[]): Promise<string> {
      const url = chatEndpoint(config.baseUrl)
      let response: Response
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model: config.model,
            ...flashOptions(url, config.model, 'draft'),
            messages,
            temperature: 0.2,
            response_format: { type: 'json_object' }
          }),
          signal: AbortSignal.timeout(30_000)
        })
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        throw new Error(`连不上 AI 服务（${config.baseUrl}）：${reason}`)
      }

      if (!response.ok) {
        const body = await response.text().catch(() => '')
        throw new Error(`AI 请求失败（HTTP ${response.status}）：${body.slice(0, 200)}`)
      }

      const data = (await response.json()) as {
        choices?: { finish_reason?: string; message?: { content?: string } }[]
      }
      if (data.choices?.[0]?.finish_reason === 'length') throw new Error('AI 输出达到长度上限，请缩短内容后重试')
      const content = data.choices?.[0]?.message?.content
      if (typeof content !== 'string' || content.trim() === '') {
        throw new Error('AI 返回内容为空')
      }
      return content
    }
  }
}
