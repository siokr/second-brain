import { randomUUID } from 'node:crypto'
import type { QaCandidate, QaLocatePayload, QaLocateResult, QaSearchPayload, QaSearchResult } from '../../shared/qa'
import type { SearchRequestDeps } from './request'
import { MAX_SOURCES, qaBranchOptions, corpusPassages, collectEvidence, readEvidence, type Evidence, type QaScope } from './qa-evidence'
import { QA_MAX_CHARS } from './qa-passage'
import { createQaSend, type QaSendDeps } from './qa-send'
import { rankQaCorpus, type OfflineModel, type RankedPassage } from './qa-semantic'
import { watchWrites } from './semantic'

type QaDeps = Pick<SearchRequestDeps, 'getDb' | 'getRepos' | 'lockEpoch' | 'isVaultLocked'> & QaSendDeps

interface Request {
  id: string
  scope: QaScope
  sources: Map<string, Evidence>
  check: () => void
}

function validSearch(input: QaSearchPayload): boolean {
  return !!input && typeof input.query === 'string' && !!input.query.trim() &&
    Array.from(input.query.trim()).length <= QA_MAX_CHARS &&
    Array.isArray(input.branchIds) && input.branchIds.length > 0 &&
    Array.from(input.branchIds).every(id => typeof id === 'string' && !!id.trim()) &&
    (input.includeDescendants === undefined || typeof input.includeDescendants === 'boolean') &&
    Object.keys(input).every(key => ['query', 'branchIds', 'includeDescendants'].includes(key))
}

/** 每个工作台窗口一份。清除时释放整张来源表，旧的 S1 即使重名也不再有效。 */
export function createQaSession(deps: QaDeps) {
  let roleId = ''
  let generation = 0
  let active: Request | null = null

  const send = createQaSend(deps, locate)

  function clear(): void {
    generation++
    send.cancel()
    active = null
  }

  function setRole(id: string): void {
    clear()
    roleId = typeof id === 'string' ? id : ''
  }

  function openScope(input: QaSearchPayload) {
    const db = deps.getDb()
    const repos = deps.getRepos()
    if (!db || !repos || !roleId || deps.isVaultLocked()) return null
    const epoch = deps.lockEpoch()
    const checkWrites = watchWrites(db)
    if (!repos.roles.get(roleId)) return null
    const scope: QaScope = {
      roleId, roots: new Set(input.branchIds), includeDescendants: input.includeDescendants === true
    }
    function check(): void {
      if (deps.getDb() !== db || deps.getRepos() !== repos || deps.isVaultLocked() ||
          deps.lockEpoch() !== epoch || roleId !== scope.roleId) throw new Error('问答范围已失效')
      checkWrites()
    }
    return { repos, scope, check }
  }

  // 主进程内部接口，不注册 IPC。保留本次选区快照，后续异步批次还须在使用结果前调用 check。
  function openCorpus(input: QaSearchPayload) {
    clear()
    if (!validSearch(input)) return null
    const context = openScope(input)
    if (!context) return null
    return createCorpus(context, input.query.trim())
  }

  type Context = NonNullable<ReturnType<typeof openScope>>
  function createCorpus(context: Context, query: string) {
    const ticket = generation
    const check = (): void => {
      if (ticket !== generation) throw new Error('问答检索已取消')
      context.check()
    }
    return { query, check, passages: corpusPassages(context.repos, context.scope, check) }
  }

  function search(input: QaSearchPayload): QaSearchResult {
    clear()
    if (!validSearch(input)) return { ok: false, code: 'INVALID' }
    try {
      const context = openScope(input)
      if (!context) return { ok: false, code: 'UNAVAILABLE' }
      return publish(context, collectEvidence(context.repos, context.scope, input.query.trim()))
    } catch {
      return { ok: false, code: 'UNAVAILABLE' }
    }
  }

  function publish(context: Context, evidence: Evidence[], keywordCount?: number): Extract<QaSearchResult, { ok: true }> {
    const { scope, check } = context
    const sources = new Map<string, Evidence>()
    const candidates = evidence.map((source, index): QaCandidate => {
      const ref = 'S' + (index + 1)
      sources.set(ref, source)
      const item = { ref, title: source.title, text: source.text, truncated: source.truncated }
      if (keywordCount === undefined) return item
      return { ...item, match: index < keywordCount ? 'keyword' : 'semantic' }
    })
    check()
    const requestId = randomUUID()
    if (sources.size) active = { id: requestId, scope, sources, check }
    return { ok: true, requestId, candidates }
  }

  /** 仅供主进程主动调用。input.query 与现有关键词入口相同，完整问题仅用于本地语义排序。 */
  async function searchHybrid(input: QaSearchPayload, question: string, model: OfflineModel): Promise<QaSearchResult> {
    clear()
    if (!validSearch(input) || typeof question !== 'string' || Array.from(question.trim()).length > QA_MAX_CHARS) {
      return { ok: false, code: 'INVALID' }
    }
    try {
      const context = openScope(input)
      if (!context) return { ok: false, code: 'UNAVAILABLE' }
      const { repos, scope } = context
      const keyword = input.query.trim()
      const hits = collectEvidence(repos, scope, keyword)
      const count = hits.length
      if (count === MAX_SOURCES) return publish(context, hits, count)

      const corpus = createCorpus(context, question.trim() || keyword)
      let ranked: RankedPassage[]
      try {
        ranked = await rankQaCorpus(corpus, model)
      } catch {
        // 只在原选区仍有效时降级。迟到的失败也不能覆盖新请求。
        corpus.check()
        return { ...publish(context, hits, count), semanticUnavailable: true }
      }
      corpus.check()
      for (const part of ranked) {
        if (hits.some(hit => hit.entryId === part.entryId)) continue
        const entry = readEvidence(repos, scope, part)
        if (!entry) return { ok: false, code: 'STALE' }
        hits.push({ ...part, title: entry.title, createdAt: entry.createdAt })
        if (hits.length === MAX_SOURCES) break
      }
      return publish(context, hits, count)
    } catch {
      return { ok: false, code: 'UNAVAILABLE' }
    }
  }

  function locate(input: QaLocatePayload): QaLocateResult {
    const request = active
    if (!request || !input || input.requestId !== request.id ||
        Object.keys(input).some(key => key !== 'requestId' && key !== 'ref')) return { ok: false, code: 'STALE' }
    const source = request.sources.get(input.ref)
    if (!source) return { ok: false, code: 'STALE' }
    try {
      request.check()
      const repos = deps.getRepos()
      const entry = repos && readEvidence(repos, request.scope, source)
      request.check()
      if (entry) {
        return { ok: true, title: entry.title, bodyMd: entry.bodyMd, start: source.start, end: source.end }
      }
    } catch {
      // 连接失效、权限变化和来源删除给出相同结果，底层错误不得携带原文出主进程。
    }
    clear()
    return { ok: false, code: 'STALE' }
  }

  function branches() {
    try {
      const repos = deps.getRepos()
      if (!roleId || !repos || !deps.getDb() || deps.isVaultLocked()) return []
      return qaBranchOptions(repos, roleId)
    } catch {
      return []
    }
  }

  return { setRole, clear, search, searchHybrid, openCorpus, locate, branches, ...send }
}
