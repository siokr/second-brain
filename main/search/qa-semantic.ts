import { setImmediate as yieldTurn } from 'node:timers/promises'
import type { createOfflineEmbedder } from './local-embedder'
import type { createQaSession } from './qa'
import { MAX_SOURCES, type CorpusPassage } from './qa-evidence'
import { checkVectors, cosine, SEMANTIC_BATCH_SIZE, SEMANTIC_MIN_SCORE } from './semantic'

type Corpus = NonNullable<ReturnType<ReturnType<typeof createQaSession>['openCorpus']>>
export type OfflineModel = ReturnType<typeof createOfflineEmbedder>
export type RankedPassage = CorpusPassage & { score: number }

/** 单次检索，向量只在当前批次参与比较。返回值仅供主进程合并，不能直接作为发送依据。 */
export async function rankQaCorpus(corpus: Corpus, model: OfflineModel): Promise<RankedPassage[]> {
  const { check, passages, query } = corpus
  const best: RankedPassage[] = []
  let queryVector: Float32Array | undefined

  async function embed(texts: string[], kind: 'query' | 'document') {
    check()
    const vectors = await model.embed(texts, kind, check)
    check()
    checkVectors(vectors, texts.length, model.dim)
    if (vectors.some(vector => !vector.every(Number.isFinite))) throw new Error('本地向量无效')
    return vectors
  }

  async function rank(batch: CorpusPassage[]) {
    queryVector ??= (await embed([query], 'query'))[0]!
    const vectors = await embed(batch.map(part => part.text), 'document')
    check()
    for (const [i, part] of batch.entries()) {
      const score = cosine(queryVector, vectors[i]!)
      if (score < SEMANTIC_MIN_SCORE) continue
      // 一条长笔记只占一个位置。同分时保留首次命中的片段。
      const previous = best.findIndex(hit => hit.entryId === part.entryId)
      if (previous >= 0) {
        if (best[previous]!.score >= score) continue
        best.splice(previous, 1)
      }
      best.push({ ...part, score })
      best.sort((a, b) => b.score - a.score || a.entryId.localeCompare(b.entryId))
      if (best.length > MAX_SOURCES) best.pop()
    }
  }

  try {
    if (model.offline !== true) throw new Error('问答只允许离线嵌入')
    let batch: CorpusPassage[] = []
    for (const part of passages) {
      batch.push(part)
      if (batch.length < SEMANTIC_BATCH_SIZE) continue
      await rank(batch)
      batch = []
      await yieldTurn()
    }
    if (batch.length) await rank(batch)
    check()
    return best
  } finally {
    passages.return(undefined)
  }
}
