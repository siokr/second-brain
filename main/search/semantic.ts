/**
 * 本地语义检索的数据层（S24，D52 / D53）。
 *
 * - 持久化：`entry_embedding` 只存 public / shared 且可读的条目（标题 + 正文 + 字段值）。
 * - 敏感：encrypted / strict 的向量**永不落盘**；保险库解锁时在本次查询内临时嵌入参与排序，
 *   进程内用完即丢；锁定时完全不参与，结果只给 `complete=false` 布尔（D51，不报数量）。
 * - 排序：余弦相似度降序；默认最低相似度 0.42、最多 20 条。
 */
import { createHash } from 'node:crypto'
import type { Branch, Entry, FieldValue } from '../../shared/domain'
import { isSensitiveLevel } from '../../shared/domain'
import type { Database } from '../db/database'
import type { Repositories } from '../repos'
import {
  buildMessage,
  buildPaths,
  buildSnippet,
  isDescendantOf,
  type SearchHit,
  type SearchResult
} from './index'
import type { SemanticEmbedder } from './local-embedder'

export const SEMANTIC_MIN_SCORE = 0.42
export const SEMANTIC_DEFAULT_LIMIT = 20
/** 送入嵌入模型的文本上限（字符）：标题 120 / 正文 800 / 每个字段值 120 / 合计 1200。 */
export const SEMANTIC_MAX_CHARS = 1200
export const SEMANTIC_TITLE_MAX_CHARS = 120
export const SEMANTIC_BODY_MAX_CHARS = 800
export const SEMANTIC_FIELD_MAX_CHARS = 120
export const SEMANTIC_BATCH_SIZE = 16
export const SEMANTIC_EMPTY_QUERY_MESSAGE = '请输入要搜索的内容。'
export const SEMANTIC_NO_HIT_MESSAGE = '没有找到语义相近的条目。'
export const SEMANTIC_INCOMPLETE_SUFFIX = '但有内容因保险库锁定或读不出来没有搜到，解锁后重试。'

/** 仓储默认 limit=200：同步/检索必须自己分页，不能静默截断。 */
const ENTRY_PAGE_SIZE = 500

function fieldToString(value: FieldValue | undefined): string {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}

/**
 * 一条条目送去嵌入的文本：标题 + 正文 + 字段字符串值（字段名按字典序，结果确定）。
 * 上限：标题 120 / 正文 800 / 每个字段值 120 / 合计 1200 字符——模型输入只有 512 token，
 * 超长部分只会拖慢推理、挤掉后面的信息。**上限之外的内容不参与语义相似度。**
 */
export function entryContentText(entry: Pick<Entry, 'title' | 'bodyMd' | 'fields'>): string {
  const parts: string[] = []
  const title = entry.title.trim()
  if (title) parts.push(title.slice(0, SEMANTIC_TITLE_MAX_CHARS))
  const body = entry.bodyMd.trim()
  if (body) parts.push(body.slice(0, SEMANTIC_BODY_MAX_CHARS))
  for (const key of Object.keys(entry.fields).sort()) {
    const text = fieldToString(entry.fields[key])
    if (text) parts.push(`${key}: ${text.slice(0, SEMANTIC_FIELD_MAX_CHARS)}`)
  }
  return parts.join('\n').slice(0, SEMANTIC_MAX_CHARS)
}

export function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export interface SemanticIndexStats {
  /** 本次真正写入/更新了向量的条目数 */
  embedded: number
  /** 模型、维度、内容哈希都没变，直接复用已有向量的条目数 */
  reused: number
  /** 不再属于索引集合（软删 / 变敏感 / 分支或角色删了）而被清掉的行数 */
  removed: number
  /** 同步完成后 `entry_embedding` 的总行数 */
  total: number
}

export interface SemanticSyncOptions {
  /** 每批嵌入多少条（默认 16） */
  batchSize?: number
  now?: () => number
}

interface EmbeddingRow {
  entryId: string
  model: string
  dim: number
  contentHash: string
  vector: Uint8Array
}

function readEmbeddingRows(db: Database): EmbeddingRow[] {
  return db
    .prepare('SELECT entry_id AS entryId, model, dim, content_hash AS contentHash, vector FROM entry_embedding')
    .all<EmbeddingRow>()
}

function float32ToBlob(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength).slice()
}

function blobToFloat32(bytes: Uint8Array): Float32Array {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4))
}

function listAllEntries(repos: Repositories, branchId: string): Entry[] {
  const all: Entry[] = []
  for (let offset = 0; ; offset += ENTRY_PAGE_SIZE) {
    const page = repos.entries.listByBranch(branchId, { limit: ENTRY_PAGE_SIZE, offset })
    all.push(...page)
    if (page.length < ENTRY_PAGE_SIZE) break
  }
  return all
}

export function checkVectors(vectors: Float32Array[], expected: number, dim: number): void {
  if (vectors.length !== expected) {
    throw new Error(`嵌入器返回数量不符（期望 ${expected}，实际 ${vectors.length}）`)
  }
  for (const vector of vectors) {
    if (!vector || vector.length !== dim) {
      throw new Error(`嵌入向量维度不符（期望 ${dim}，实际 ${vector?.length ?? 0}）`)
    }
  }
}

/** 写入事务里的最后一道门：嵌入期间条目被删 / 改敏感 / 分支变敏感，就不写它的向量。 */
const STILL_INDEXABLE_SQL = `
  SELECT 1 AS ok
    FROM entry e
    JOIN branch b ON b.id = e.primary_branch_id AND b.deleted_at IS NULL
    JOIN role r ON r.id = b.role_id AND r.deleted_at IS NULL
   WHERE e.id = :entryId AND e.deleted_at IS NULL
     AND e.security IN ('public', 'shared') AND b.security IN ('public', 'shared')
`

/**
 * 增量同步可见条目的向量索引。
 * 只遍历 public/shared 分支里的 public/shared 且读得出来的条目；敏感分支连读都不读。
 * 按 (model, dim, content_hash) 跳过未变条目；只 embed 新增/变更；删掉不再属于集合的行。
 */
export async function syncSemanticIndex(
  db: Database,
  repos: Repositories,
  embedder: SemanticEmbedder,
  options?: SemanticSyncOptions
): Promise<SemanticIndexStats> {
  const now = options?.now ?? Date.now
  const batchSize = options?.batchSize && options.batchSize > 0 ? Math.floor(options.batchSize) : SEMANTIC_BATCH_SIZE

  const checkWrites = watchWrites(db)
  const desired = new Map<string, { text: string; hash: string }>()
  for (const role of repos.roles.list()) {
    for (const branch of repos.branches.listByRole(role.id)) {
      /* 敏感分支整段不读：锁定时仓储只会给占位；解锁时读出来也不该进落盘索引。 */
      if (isSensitiveLevel(branch.security)) continue
      for (const entry of listAllEntries(repos, branch.id)) {
        /* 敏感条目（可能在公开分支里）与读不出来的条目都不是索引候选。 */
        if (isSensitiveLevel(entry.security) || entry.locked) continue
        const text = entryContentText(entry)
        desired.set(entry.id, { text, hash: contentHash(text) })
      }
    }
  }

  const existing = new Map(db.prepare(
    'SELECT entry_id AS entryId, model, dim, content_hash AS contentHash FROM entry_embedding'
  ).all<Omit<EmbeddingRow, 'vector'>>().map((row) => [row.entryId, row]))
  const toEmbed: { entryId: string; text: string; hash: string }[] = []
  let reused = 0
  for (const [entryId, doc] of desired) {
    const row = existing.get(entryId)
    if (row && row.model === embedder.model && row.dim === embedder.dim && row.contentHash === doc.hash) {
      reused += 1
      continue
    }
    toEmbed.push({ entryId, ...doc })
  }

  const staleIds: string[] = []
  for (const entryId of existing.keys()) {
    if (!desired.has(entryId)) staleIds.push(entryId)
  }

  /* 嵌入在事务外做（异步）；先算好，再一次性落库，避免长事务卡住其他 IPC。 */
  const fresh: { entryId: string; hash: string; vector: Uint8Array }[] = []
  for (let index = 0; index < toEmbed.length; index += batchSize) {
    if (index > 0) await new Promise<void>((resolve) => setImmediate(resolve))
    const batch = toEmbed.slice(index, index + batchSize)
    const vectors = await embedder.embed(batch.map((item) => item.text), 'document')
    checkVectors(vectors, batch.length, embedder.dim)
    batch.forEach((item, i) => {
      fresh.push({ entryId: item.entryId, hash: item.hash, vector: float32ToBlob(vectors[i] as Float32Array) })
    })
  }

  let embedded = 0
  const updatedAt = now()
  db.transaction(() => {
    checkWrites()
    for (const id of staleIds) db.prepare('DELETE FROM entry_embedding WHERE entry_id = :id').run({ id })
    const upsert = db.prepare(
      `INSERT INTO entry_embedding (entry_id, model, dim, content_hash, vector, updated_at)
       VALUES (:entryId, :model, :dim, :contentHash, :vector, :updatedAt)
       ON CONFLICT(entry_id) DO UPDATE SET
         model = excluded.model, dim = excluded.dim, content_hash = excluded.content_hash,
         vector = excluded.vector, updated_at = excluded.updated_at`
    )
    for (const item of fresh) {
      if (db.prepare(STILL_INDEXABLE_SQL).get({ entryId: item.entryId }) === undefined) {
        /* 嵌入期间条目被删/变敏感：不写新向量，连旧行也一起清掉，别留到下一次同步。 */
        db.prepare('DELETE FROM entry_embedding WHERE entry_id = :entryId').run({ entryId: item.entryId })
        continue
      }
      upsert.run({
        entryId: item.entryId,
        model: embedder.model,
        dim: embedder.dim,
        contentHash: item.hash,
        vector: item.vector,
        updatedAt
      })
      embedded += 1
    }
  })

  const total = Number(
    db.prepare('SELECT COUNT(*) AS n FROM entry_embedding').get<{ n: number }>()?.n ?? 0
  )
  return { embedded, reused, removed: staleIds.length, total }
}

/** 清空后全量重建（模型/维度/索引损坏时的兜底）。 */
export async function rebuildSemanticIndex(
  db: Database,
  repos: Repositories,
  embedder: SemanticEmbedder,
  options?: SemanticSyncOptions
): Promise<SemanticIndexStats> {
  db.prepare('DELETE FROM entry_embedding').run()
  return syncSemanticIndex(db, repos, embedder, options)
}

export interface SemanticSearchOptions {
  repos: Repositories
  db: Database
  embedder: SemanticEmbedder
  /** 保险库是否锁定。锁定时敏感内容完全不参与排序 */
  vaultLocked: boolean
  checkSession?: () => void
  query: string
  /** 最多返回多少条（默认 20） */
  limit?: number
  /** 只在这些分支里搜（含子孙分支，不给 = 全部） */
  branchIds?: string[]
  /** 最低余弦相似度（默认 0.42） */
  minScore?: number
}

interface Candidate {
  entry: Entry
  branch: Branch
  vector: Float32Array
}

interface PendingDoc {
  entry: Entry
  branch: Branch
  text: string
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length && i < b.length; i += 1) {
    const x = a[i] as number
    const y = b[i] as number
    dot += x * y
    normA += x * x
    normB += y * y
  }
  if (normA === 0 || normB === 0) return 0
  /* 理论范围 [-1,1]；对外相似度约定为 0–1 */
  return Math.max(0, Math.min(1, dot / Math.sqrt(normA * normB)))
}

// total_changes 覆盖同一连接，data_version 覆盖其他连接。任意写入都保守作废旧快照。
export function watchWrites(db: Database): () => void {
  const read = () => db.prepare(
    'SELECT total_changes() AS local, data_version AS external FROM pragma_data_version'
  ).get<{ local: number; external: number }>()!
  const start = read()
  return () => {
    const end = read()
    if (end.local !== start.local || end.external !== start.external) {
      throw new Error('检索期间数据已变化，请重新搜索。')
    }
  }
}

// 只共享公开索引同步。查询文本、解锁态候选和推理结果都属于单次请求。
const syncing = new WeakMap<Database, { embedder: SemanticEmbedder; task: Promise<SemanticIndexStats> }>()

function syncForSearch(db: Database, repos: Repositories, embedder: SemanticEmbedder) {
  const active = syncing.get(db)
  if (active?.embedder === embedder) return active.task
  const task = syncSemanticIndex(db, repos, embedder).finally(() => {
    if (syncing.get(db)?.task === task) syncing.delete(db)
  })
  syncing.set(db, { embedder, task })
  return task
}

/**
 * 语义检索。步骤：
 * 1. 先增量同步可见（public / shared）条目的落盘索引；
 * 2. 嵌入查询（带 BGE 检索指令前缀）；
 * 3. 可见条目用落盘向量算余弦；解锁态再把敏感条目临时嵌入（**绝不写回 DB**）；
 * 4. 过滤 score >= minScore、降序、截断 limit，构造命中。
 * `scanned` 只计实际参与了比较的条目；`complete` 只给布尔（D51）。
 */
export async function semanticSearch(options: SemanticSearchOptions): Promise<SearchResult> {
  const { repos, db, embedder, vaultLocked, branchIds } = options
  const query = options.query.trim()
  if (!query) {
    return { hits: [], scanned: 0, complete: true, message: SEMANTIC_EMPTY_QUERY_MESSAGE }
  }
  const limit =
    options.limit !== undefined && Number.isFinite(options.limit) && options.limit > 0
      ? Math.floor(options.limit)
      : SEMANTIC_DEFAULT_LIMIT
  const minScore = options.minScore ?? SEMANTIC_MIN_SCORE

  await syncForSearch(db, repos, embedder)
  options.checkSession?.()
  const checkWrites = watchWrites(db)
  const checkSnapshot = () => {
    options.checkSession?.()
    checkWrites()
  }

  const roles = repos.roles.list()
  const allBranches = roles.flatMap((role) => repos.branches.listByRole(role.id))
  const targets = branchIds
    ? allBranches.filter((branch) => branchIds.includes(branch.id) || isDescendantOf(branch, branchIds, allBranches))
    : allBranches
  const paths = buildPaths(allBranches, roles)
  const roleNames = new Map(roles.map((role) => [role.id, role.name]))

  const index = new Map<string, { dim: number; contentHash: string; vector: Float32Array }>()
  for (const row of readEmbeddingRows(db)) {
    if (row.model !== embedder.model) continue
    index.set(row.entryId, { dim: row.dim, contentHash: row.contentHash, vector: blobToFloat32(row.vector) })
  }

  const candidates: Candidate[] = []
  const pendingDocs: PendingDoc[] = []
  let complete = true

  for (const branch of targets) {
    const branchSensitive = isSensitiveLevel(branch.security)
    /* 锁定时敏感分支整段不读（与关键词检索同口径）；只留布尔缺口，不报数量。 */
    if (branchSensitive && vaultLocked) {
      complete = false
      continue
    }

    for (const entry of listAllEntries(repos, branch.id)) {
      if (entry.primaryBranchId !== branch.id) continue
      /* 已解锁也读不出来 = 内容损坏；锁定时则是占位。对外都是「结果不完整」。 */
      if (entry.locked) {
        complete = false
        continue
      }
      const sensitive = branchSensitive || isSensitiveLevel(entry.security)
      if (sensitive) {
        /* 锁定时敏感条目不参与；解锁时临时嵌入，绝不写回 entry_embedding。 */
        if (vaultLocked) {
          complete = false
          continue
        }
        pendingDocs.push({ entry, branch, text: entryContentText(entry) })
        continue
      }

      const text = entryContentText(entry)
      const row = index.get(entry.id)
      if (row && row.dim === embedder.dim && row.contentHash === contentHash(text)) {
        candidates.push({ entry, branch, vector: row.vector })
      } else {
        /* 索引行缺失 / 过期（极少见：同步期间并发改动）→ 本次临时嵌入，不落盘。 */
        pendingDocs.push({ entry, branch, text })
      }
    }
  }

  const queryVectors = await embedder.embed([query], 'query')
  checkSnapshot()
  checkVectors(queryVectors, 1, embedder.dim)
  const queryVector = queryVectors[0] as Float32Array

  for (let index0 = 0; index0 < pendingDocs.length; index0 += SEMANTIC_BATCH_SIZE) {
    if (index0 > 0) await new Promise<void>((resolve) => setImmediate(resolve))
    checkSnapshot()
    const batch = pendingDocs.slice(index0, index0 + SEMANTIC_BATCH_SIZE)
    const vectors = await embedder.embed(batch.map((doc) => doc.text), 'document')
    checkSnapshot()
    checkVectors(vectors, batch.length, embedder.dim)
    batch.forEach((doc, i) => {
      candidates.push({ entry: doc.entry, branch: doc.branch, vector: vectors[i] as Float32Array })
    })
  }

  const scored: { hit: SearchHit; createdAt: number }[] = []
  for (const candidate of candidates) {
    const score = cosine(queryVector, candidate.vector)
    if (score >= minScore) {
      const { entry, branch } = candidate
      scored.push({
        createdAt: entry.createdAt,
        hit: {
          entryId: entry.id,
          branchId: branch.id,
          branchPath: paths.get(branch.id) ?? branch.name,
          roleName: roleNames.get(branch.roleId) ?? '',
          title: entry.title,
          snippet: buildSnippet(entry.bodyMd, ''),
          matchedIn: ['semantic'],
          match: 'semantic',
          score,
          security: entry.security,
          createdAt: entry.createdAt
        }
      })
    }
  }

  scored.sort(
    (a, b) =>
      (b.hit.score as number) - (a.hit.score as number) ||
      b.createdAt - a.createdAt ||
      a.hit.entryId.localeCompare(b.hit.entryId)
  )
  const hits = scored.slice(0, limit).map((item) => item.hit)
  const scanned = candidates.length
  const message = hits.length > 0 ? buildMessage(hits.length, complete) : complete ? SEMANTIC_NO_HIT_MESSAGE : `${SEMANTIC_NO_HIT_MESSAGE}${SEMANTIC_INCOMPLETE_SUFFIX}`

  return { hits, scanned, complete, message }
}
