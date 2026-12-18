/**
 * S24 验收用的确定性假嵌入器：不下载模型、不联网，向量按主题词查表。
 *
 * 主题向量（8 维，已归一化）：
 * - 抽卡 → [1, 0, 0, ...]                       （查询「抽卡」的主轴）
 * - 公园 → [0.8, 0.6, 0, ...]                   （与抽卡余弦 0.8）
 * - 番茄 → [0.6, 0.8, 0, ...]                   （与抽卡余弦 0.6）
 * - 旧闻 → [0.3, 0.2, 0, ..., 0.9327]           （与抽卡余弦 0.3，低于默认阈值 0.42）
 * - 体检 → 第 5 轴；秘密日记 → 第 6 轴（与抽卡正交）
 * - 无主题：文档落第 7 轴、查询落第 8 轴（互不相关）
 */
import type { SemanticEmbedder } from '../../main/search/local-embedder'

export const S24_DIM = 8

export const S24_TOPICS: [string, number[]][] = [
  ['抽卡', [1, 0, 0, 0, 0, 0, 0, 0]],
  ['公园', [0.8, 0.6, 0, 0, 0, 0, 0, 0]],
  ['番茄', [0.6, 0.8, 0, 0, 0, 0, 0, 0]],
  ['旧闻', [0.3, 0.2, 0, 0, 0, 0, 0, 0.9327379053]],
  ['体检', [0, 0, 0, 0, 1, 0, 0, 0]],
  ['秘密日记', [0, 0, 0, 0, 0, 1, 0, 0]]
]

export interface EmbedCall {
  kind: 'query' | 'document'
  texts: string[]
}

function vectorFor(text: string, kind: 'query' | 'document', dim: number): Float32Array {
  const raw = new Array<number>(dim).fill(0)
  if (dim === S24_DIM) {
    const topic = S24_TOPICS.find(([token]) => text.includes(token))
    if (topic) {
      topic[1].forEach((value, index) => {
        raw[index] = value
      })
    } else {
      raw[kind === 'query' ? 7 : 6] = 1
    }
  } else {
    /* 维度变更的测试只需要合法且确定的向量 */
    let seed = 0
    for (const char of text) seed = (seed * 31 + (char.codePointAt(0) ?? 0)) % 100003
    for (let i = 0; i < dim; i += 1) raw[i] = ((seed + i * 17) % 19) + 1
  }
  let norm = 0
  for (const value of raw) norm += value * value
  const length = Math.sqrt(norm) || 1
  return Float32Array.from(raw, (value) => value / length)
}

export class FakeEmbedder implements SemanticEmbedder {
  readonly model: string
  readonly dim: number
  calls: EmbedCall[] = []

  constructor(options: { model?: string; dim?: number } = {}) {
    this.model = options.model ?? 'fake-bge-small-zh'
    this.dim = options.dim ?? S24_DIM
  }

  reset(): void {
    this.calls = []
  }

  /** 只取文档类调用的文本（同步 / 敏感条目临时嵌入）；不包含查询文本 */
  documentTexts(): string[] {
    return this.calls.filter((call) => call.kind === 'document').flatMap((call) => call.texts)
  }

  allTexts(): string[] {
    return this.calls.flatMap((call) => call.texts)
  }

  async embed(texts: string[], kind: 'query' | 'document'): Promise<Float32Array[]> {
    this.calls.push({ kind, texts: [...texts] })
    return texts.map((text) => vectorFor(text, kind, this.dim))
  }
}
