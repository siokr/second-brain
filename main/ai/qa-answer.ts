import type { QaAnswer } from '../../shared/qa'

export const MAX_ANSWER_BYTES = 16 * 1024
export const MAX_CLAIMS = 12
export const MAX_CLAIM_CHARS = 400

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error('INVALID_RESPONSE')
}

function pair(value: unknown, first: string, second: string): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === 2 && Object.hasOwn(value, first) && Object.hasOwn(value, second)
}

/** 只在检查时折叠全角写法，保留原始文字。编号只从 refs 读取，不允许模型在正文伪造引用。 */
function plainText(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || Array.from(value).length > MAX_CLAIM_CHARS) return false
  const text = value.normalize('NFKC')
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|<[^>]*>|\[[^\]]*\]\s*[(\[]|\[\s*S?\d+\s*\]/iu.test(text)) return false
  if (/`|\*\*.+\*\*|__.+__|~~.+~~|^\s*#{1,6}\s/u.test(text)) return false
  // URL 可以没有双斜线，例如 mailto:、data: 和自定义应用协议。
  if (/[/\\]{2}|[a-z][a-z\d+.-]*:(?=\S)/i.test(text)) return false
  if (/(?:www\.|[\p{L}\d-]+\.[a-z]{2,}\b|(?:\d{1,3}\.){3}\d{1,3}\b|localhost:\d+)/iu.test(text)) return false
  return true
}

/** S27B 必须验证完整回答。S6 的 parseJsonValue 会剪去前后说明，不适用于这里。 */
export function parseQaAnswer(content: string, refs: string[]): QaAnswer {
  requireValid(typeof content === 'string' && Buffer.byteLength(content, 'utf8') <= MAX_ANSWER_BYTES)
  let answer: unknown
  try {
    answer = JSON.parse(content)
  } catch {
    // JSON.parse 的异常可能带原文。
    throw new Error('INVALID_RESPONSE')
  }
  requireValid(pair(answer, 'status', 'claims'))
  const { status, claims } = answer
  requireValid(Array.isArray(claims) && claims.length <= MAX_CLAIMS)
  // JSON.parse 会覆盖重复键。只统计字符串之后紧跟冒号的键，不把正文里的冒号算进去。
  let fields = 0
  for (const token of content.matchAll(/"(?:[^"\\]|\\.)*"\s*(:?)/gu)) {
    if (token[1]) fields++
  }
  requireValid(fields === 2 + 2 * claims.length)
  if (status === 'insufficient') {
    requireValid(claims.length === 0)
    return { status, claims: [] }
  }
  requireValid(status === 'answered' && claims.length > 0)
  const sent = new Set(refs)
  const checked = claims.map((claim: unknown) => {
    requireValid(pair(claim, 'text', 'refs'))
    const { text, refs: citations } = claim
    requireValid(plainText(text))
    requireValid(Array.isArray(citations) && citations.length > 0 && citations.length <= sent.size)
    requireValid(citations.every(ref => typeof ref === 'string' && sent.has(ref)))
    requireValid(new Set(citations).size === citations.length)
    return { text, refs: citations }
  })
  return { status, claims: checked }
}
