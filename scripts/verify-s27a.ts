/** S27A 在内存库中捕获模拟请求。失败时仅输出断言名，不输出请求正文。 */
import assert from 'node:assert/strict'
import { Socket } from 'node:net'
import { isDeepStrictEqual } from 'node:util'
import { openAppDatabase } from '../main/db'
import { createQaSession } from '../main/search/qa'
import type { AiStatus } from '../shared/ai'
import type { QaPreviewPayload } from '../shared/qa'
import { createTestEntryCrypto } from './lib/test-entry-crypto'

let passed = 0
function check(value: unknown, label: string): asserts value {
  assert.ok(value, 'CHECK_S27A_' + label)
  passed++
}

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { release, wait }
}

async function verify() {
  const app = openAppDatabase(':memory:', { crypto: createTestEntryCrypto() })
  const { db, repos } = app
  const originalFetch = globalThis.fetch
  const originalConnect = Socket.prototype.connect
  let network = 0
  const block = (): never => { network++; throw new Error('CHECK_S27A_OFFLINE') }
  globalThis.fetch = block
  Socket.prototype.connect = block
  try {
    const { roles, branches, entries } = repos
    const roleId = roles.create({ name: 'ROLE_HIDDEN' }).id
    const other = roles.create({ name: 'D_ROLE' }).id
    const root = branches.create({ roleId, name: 'A_PATH' }).id
    const secret = branches.create({ roleId, name: 'C_PATH', parentId: root, securityOverride: 'encrypted' }).id
    const foreign = branches.create({ roleId: other, name: 'D_PATH' }).id
    const content = '后端端口为 8081'
    const hash = 'e7'.repeat(32)
    const a = entries.create({
      primaryBranchId: root, title: 'A_TITLE', fields: { memo: 'A_FIELD' },
      bodyMd: 'A_PREFIX ' + content + '。![A_IMAGE](attachment://' + hash + ')A_SUFFIX'
    })
    const b = entries.create({ primaryBranchId: root, title: 'B_TITLE', bodyMd: '端口 B_UNSELECTED' })
    const c = entries.create({ primaryBranchId: secret, title: 'C_TITLE', bodyMd: '端口 C_BODY', security: 'encrypted' })
    const d = entries.create({ primaryBranchId: foreign, title: 'D_TITLE', bodyMd: '端口 D_BODY' })
    check(entries.get(c.id)?.bodyMd === '端口 C_BODY', 'DECRYPTABLE')
    const hidden = [roleId, other, root, secret, foreign, a.id, b.id, c.id, d.id, hash, 'attachment://',
      'ROLE_HIDDEN', 'A_PATH', 'A_PREFIX', 'A_SUFFIX', 'A_TITLE', 'A_FIELD', 'A_IMAGE',
      'B_TITLE', 'B_UNSELECTED', 'C_PATH', 'C_TITLE', 'C_BODY', 'D_PATH', 'D_TITLE', 'D_BODY', 'D_ROLE']
    const status: AiStatus = {
      provider: 'openai', baseUrl: 'https://qa.invalid/v1/', model: 'demo-model',
      keyConfigured: true, encryptionAvailable: true
    }
    let config = { ...status }
    let locked = false
    let epoch = 0
    let onStatus: (() => Promise<void>) | undefined
    let onSend: ((signal: AbortSignal) => Promise<void>) | undefined
    const sent: unknown[] = []
    const count = () => sent.length
    const deps = {
      getRepos: () => repos, getDb: () => db, isVaultLocked: () => locked, lockEpoch: () => epoch,
      getAiStatus: async () => {
        const action = onStatus
        onStatus = undefined
        if (action) await action()
        return { ...config }
      },
      simulate: async (payload: unknown, signal: AbortSignal) => {
        sent.push(structuredClone(payload))
        if (onSend) await onSend(signal)
      }
    }
    const qa = createQaSession(deps)
    qa.setRole(roleId)
    const question = '阅读器后端端口是什么？'
    const input = (): QaPreviewPayload => {
      const result = qa.search({ query: '端口', branchIds: [root, foreign], includeDescendants: true })
      check(result.ok && result.candidates.length === 2, 'SEARCH')
      const selected = result.candidates.find(item => item.title === 'A_TITLE')
      check(selected, 'SELECTED')
      return { requestId: result.requestId, question, sources: [{ ref: selected.ref, text: content }] }
    }
    const prepare = async (payload = input()) => {
      const before = count()
      const preview = await qa.preview(payload)
      check(preview.ok && count() === before, 'PREVIEW')
      return preview
    }
    const reject = async (payload: QaPreviewPayload, label: string) => {
      const before = count()
      const response = await qa.preview(payload)
      check(!response.ok && count() === before, label)
    }
    const changes = () => db.prepare('SELECT total_changes() AS n').get<{ n: number }>()!.n
    const baseline = changes()
    const first = input()
    const chosen = first.sources[0]
    const expected = {
      endpoint: 'https://qa.invalid/v1/chat/completions', model: status.model,
      question, sources: [{ ...chosen }]
    }
    const view = await prepare(first)
    const privateTokens = [...hidden, first.requestId]
    check(!privateTokens.some(s => JSON.stringify(view).includes(s)), 'PREVIEW_PRIVATE')
    check(isDeepStrictEqual(view, { ...expected, ok: true, previewId: view.previewId }), 'PREVIEW_MATCH')
    const once = await Promise.all([qa.confirm(view.previewId), qa.confirm(view.previewId)])
    check(once.filter(r => r.ok && r.simulated).length === 1 && count() === 1, 'ONCE')
    check(![...privateTokens, view.previewId].some(s => JSON.stringify(sent).includes(s)), 'TRANSPORT_PRIVATE')
    check(isDeepStrictEqual(sent[0], expected), 'TRANSPORT_MATCH')
    check(!(await qa.confirm(view.previewId)).ok && count() === 1, 'REPLAY')
    check(changes() === baseline, 'READ_ONLY')

    const none = qa.search({ query: '不存在的记录', branchIds: [root] })
    check(none.ok && !none.candidates.length, 'NO_HITS')
    await reject({ ...first, requestId: none.requestId }, 'NO_SOURCES')
    const valid = input()
    const pick = valid.sources[0]
    for (const [label, source] of [
      ['INJECT', { ...pick, text: 'C_BODY' }],
      ['OTHER_RANGE', { ...pick, text: 'A_SUFFIX' }],
      ['DISJOINT', { ...pick, text: '后端8081' }],
      ['EMPTY_TEXT', { ...pick, text: ' ' }],
      ['UNKNOWN', { ...pick, ref: 'S99' }],
      ['EXTRA_FIELD', { ...pick, title: 'A_TITLE' }]
    ] as const) await reject({ ...valid, sources: [{ ...source }] }, label)
    await reject({ ...valid, sources: [] }, 'NONE')
    await reject({ ...valid, sources: [pick, pick] }, 'DUPLICATE')
    await reject({ ...valid, question: '  ' }, 'EMPTY_QUESTION')
    await reject({ ...valid, authorized: true } as QaPreviewPayload, 'FORGED')
    await reject(first, 'OLD_REQUEST')
    config.keyConfigured = false
    const unconfigured = await qa.preview(input())
    check(!unconfigured.ok && unconfigured.code === 'UNCONFIGURED' && count() === 1, 'UNCONFIGURED')
    config = { ...status }
    const canceled = await prepare()
    qa.cancel()
    check(!(await qa.confirm(canceled.previewId)).ok && count() === 1, 'CANCEL')
    const newer = input()
    const old = await prepare(newer)
    const next = await prepare({ ...newer, question: '改变问题' })
    check(!(await qa.confirm(old.previewId)).ok && count() === 1, 'REPLACED')
    check((await qa.confirm(next.previewId)).ok && count() === 2, 'CURRENT')

    async function invalid(label: string, action: () => void) {
      const before = count()
      const preview = await prepare()
      action()
      check(!(await qa.confirm(preview.previewId)).ok && count() === before, label)
    }
    await invalid('MODEL', () => { config.model = 'next' })
    config = { ...status }
    await invalid('ENDPOINT', () => { config.baseUrl = 'https://other.invalid' })
    config = { ...status }
    await invalid('KEY_REMOVED', () => { config.keyConfigured = false })
    config = { ...status }
    await invalid('LOCKED', () => { locked = true })
    locked = false
    await invalid('RELOCK', () => { epoch++ })
    await invalid('ROLE', () => { qa.setRole(other); qa.setRole(roleId) })
    await invalid('CLEAR', () => qa.clear())
    await invalid('RESEARCH', () => { input() })
    await invalid('EDIT', () => entries.update(a.id, { title: 'A_TITLE' + '_EDIT' }))
    entries.update(a.id, { title: 'A_TITLE' })
    await invalid('PROVIDER', () => { config.provider = 'deepseek' })
    config = { ...status }
    const secretEndpoint = 'https://qa.invalid/v1?token=NOT_FOR_VIEW'
    config.baseUrl = secretEndpoint
    const target = await qa.preview(input())
    check(!target.ok && !JSON.stringify(target).includes('NOT_FOR_VIEW'), 'ADDRESS')
    config = { ...status }

    const multi = qa.search({ query: '端口', branchIds: [root] })
    check(multi.ok && multi.candidates.length === 2, 'MULTI_FIXTURE')
    const pair = multi.candidates.map(({ ref, text }) => ({ ref, text })).reverse()
    const both = { question, requestId: multi.requestId, sources: pair }
    await reject({ ...both, sources: [pair[0], { ...pair[1], text: 'D_BODY' }] }, 'SECOND_FORGED')
    const ready = await prepare(both)
    check(isDeepStrictEqual(ready.sources, pair) && (await qa.confirm(ready.previewId)).ok &&
      isDeepStrictEqual(sent.at(-1), { ...expected, sources: pair }), 'PAIR')
    const pending = input()
    const pause = gate()
    onStatus = () => pause.wait
    const early = qa.preview(pending)
    const latest = await prepare({ ...pending, question: '新问题' })
    pause.release()
    check(!(await early).ok, 'PREVIEW_RACE')
    const snapshot = structuredClone(latest)
    latest.sources[0].text = 'C_BODY'
    pending.sources[0].text = 'D_BODY'
    latest.question = '篡改'
    check((await qa.confirm(latest.previewId)).ok &&
      isDeepStrictEqual(sent.at(-1), { ...expected, question: '新问题', sources: snapshot.sources }), 'SNAPSHOT')

    const afterEdits = count()
    onStatus = async () => { epoch++ }
    await reject(input(), 'PREVIEW_RECHECK')
    const beforeCancel = await prepare()
    onStatus = async () => { qa.cancel() }
    check(!(await qa.confirm(beforeCancel.previewId)).ok && count() === afterEdits, 'PENDING_CANCEL')
    const beforeEdit = await prepare()
    onStatus = async () => { entries.update(a.id, { bodyMd: content + ' 已修改' }) }
    check(!(await qa.confirm(beforeEdit.previewId)).ok && count() === afterEdits, 'PENDING_EDIT')

    const throwing = await prepare()
    onSend = async () => { throw new Error('PRIVATE_FAILURE') }
    const error = await qa.confirm(throwing.previewId)
    check(!error.ok && !JSON.stringify(error).includes('PRIVATE_FAILURE'), 'SANITIZE')
    check(!(await qa.confirm(throwing.previewId)).ok && count() === afterEdits + 1, 'NO_RETRY')
    const busy = await prepare()
    let aborted = false
    onSend = async signal => {
      qa.cancel()
      aborted = signal.aborted
    }
    const response = await qa.confirm(busy.previewId)
    check(aborted, 'ABORT')
    check(!response.ok, 'LATE')
    const deleted = await prepare()
    onSend = async () => { entries.softDelete(a.id) }
    check(!(await qa.confirm(deleted.previewId)).ok, 'LATE_DELETE')

    const local = createQaSession({ ...deps, simulate: undefined })
    local.setRole(roleId)
    const last = local.search({ query: 'B_UNSELECTED', branchIds: [root] })
    check(last.ok && last.candidates.length === 1, 'LOCAL_FIXTURE')
    const lastView = await local.preview({
      requestId: last.requestId, question,
      sources: last.candidates.map(({ ref, text }) => ({ ref, text }))
    })
    check(lastView.ok && (await local.confirm(lastView.previewId)).ok, 'LOCAL')
    check(network === 0, 'OFFLINE')
    console.log('PASS S27A: ' + passed + ' checks, simulated only, network=0')
  } finally {
    globalThis.fetch = originalFetch
    Socket.prototype.connect = originalConnect
    app.close()
  }
}

void verify()
