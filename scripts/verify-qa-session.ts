/** 真实 SQLite → 确认 → 请求构造 → 模拟 HTTP → 解析。任何真实 fetch 都视为失败。 */
import assert from 'node:assert/strict'
import { openAppDatabase } from '../main/db'
import { createQaSession } from '../main/search/qa'
import type { FetchLike } from '../main/ai/client'
import type { AiStatus } from '../shared/ai'

let checks = 0
function check(ok: unknown, tag: string): asserts ok {
  assert.ok(ok, 'CHECK_DELIVERY_' + tag)
  checks++
}
async function run() {
  const app = openAppDatabase(':memory:')
  const { repos, db } = app
  const original = globalThis.fetch
  let network = 0
  globalThis.fetch = async () => { network++; throw new Error() }
  try {
    const roleId = repos.roles.create({ name: '演示' }).id
    const branch = repos.branches.create({ roleId, name: '私有路径' }).id
    const item = repos.entries.create({ primaryBranchId: branch, title: '隐藏标题', bodyMd: '后端端口 8081。' })
    const config: AiStatus = { model: 'demo', provider: 'openai', baseUrl: 'https://example.invalid',
      keyConfigured: true, encryptionAvailable: true }
    let calls = 0
    let onKey = () => {}
    let key = 'fixture'
    let effect = () => {}
    let response = 'ok'
    let signal: AbortSignal | null | undefined
    let payload = ''
    const fetchImpl: FetchLike = async (_url, init) => {
      calls++
      signal = init.signal
      payload = JSON.parse(String(init.body)).messages[1].content
      effect()
      if (response === 'offline') throw new Error('private')
      if (response === 'timeout') return new Promise(() => {})
      const content = JSON.stringify({ status: 'answered', claims: [{ text: '8081', refs: [response === 'ok' ? 'S1' : 'S2'] }] })
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }))
    }
    let activeDb = db
    const qa = createQaSession({
      getDb: () => activeDb, getRepos: () => repos, isVaultLocked: () => false, lockEpoch: () => 0,
      getAiStatus: async () => ({ ...config }),
      transport: { fetchImpl, readApiKey: async () => { onKey(); return key }, timeoutMs: 100 }
    })
    qa.setRole(roleId)
    const result = qa.search({ query: '端口', branchIds: [branch] })
    check(result.ok && result.candidates.length === 1, 'SOURCE')
    const selection = { question: '端口？', sources: [{ ref: 'S1', text: '端口 8081' }] }
    const preview = async () => {
      const view = await qa.preview({ requestId: result.requestId, ...selection })
      check(view.ok, 'PREVIEW')
      return view.previewId
    }
    const confirm = async () => qa.confirm(await preview())
    const id = await preview()
    const valid = await qa.confirm(id)
    check(valid.ok && !valid.simulated && valid.answer.claims[0]?.text === '8081', 'ANSWER')
    check(payload === JSON.stringify(selection), 'EXACT')
    const count = () => calls
    check(!(await qa.confirm(id)).ok && count() === 1, 'ONCE')
    for (const [mode, code] of [['bad', 'INVALID_RESPONSE'], ['offline', 'NETWORK'], ['timeout', 'TIMEOUT']]) {
      response = mode
      const previous = count()
      const failure = await confirm()
      check(!failure.ok && failure.code === code && count() === previous + 1, code)
      check(qa.locate({ requestId: result.requestId, ref: 'S1' }).ok, 'RETAIN')
    }
    response = 'ok'
    const before = count()
    key = ''
    const empty = await confirm()
    check(!empty.ok && empty.code === 'UNCONFIGURED' && count() === before, 'KEY')
    key = 'fixture'
    onKey = () => { config.model = 'changed' }
    check(!(await confirm()).ok && count() === before, 'CONFIG')
    onKey = () => qa.cancel()
    check(!(await confirm()).ok && count() === before, 'CANCEL_KEY')
    onKey = () => {}
    effect = () => qa.cancel()
    const cancelled = await confirm()
    check(!cancelled.ok && cancelled.code === 'STALE' && signal?.aborted, 'CANCEL_WAIT')
    effect = () => { repos.entries.softDelete(item.id) }
    const late = await confirm()
    check(!late.ok && late.code === 'STALE', 'DELETE')
    const other = openAppDatabase(':memory:')
    try {
      repos.entries.create({ primaryBranchId: branch, title: '切库', bodyMd: '后端端口 8081。' })
      const fresh = qa.search({ query: '端口', branchIds: [branch] })
      assert.ok(fresh.ok)
      const next = await qa.preview({ requestId: fresh.requestId, ...selection })
      assert.ok(next.ok)
      const prior = count()
      effect = () => { activeDb = other.db }
      const switched = await qa.confirm(next.previewId)
      activeDb = db
      check(!switched.ok && switched.code === 'STALE' && count() === prior + 1 &&
        !qa.locate({ requestId: fresh.requestId, ref: 'S1' }).ok, 'DATABASE')
    } finally {
      other.close()
    }
    check(network === 0, 'OFFLINE')
    console.log('PASS DELIVERY', checks, 'checks, network=0')
  } finally {
    globalThis.fetch = original
    app.close()
  }
}
void run()
