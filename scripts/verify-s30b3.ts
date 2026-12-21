/** S30B.3 真实 SQLite 与问答会话。只模拟向量与发送出口，不访问网络。 */
import assert from 'node:assert/strict'
import { openAppDatabase } from '../main/db'
import { createQaSession } from '../main/search/qa'
import type { OfflineModel } from '../main/search/qa-semantic'
import { createOfflineEmbedder } from '../main/search/local-embedder'
import { resolve } from 'node:path'

let checks = 0
function check(value: unknown, label: string): asserts value {
  assert.ok(value, 'CHECK_S30B3_' + label)
  checks++
}

async function run() {
  const app = openAppDatabase(':memory:')
  const { repos, db } = app
  let network = 0
  const original = globalThis.fetch
  globalThis.fetch = async () => { network++; throw Error('禁止联网') }
  try {
    const roleId = repos.roles.create({ name: '演示' }).id
    const root = repos.branches.create({ roleId, name: '选区' }).id
    const put = (title: string, bodyMd: string) => repos.entries.create({ primaryBranchId: root, title, bodyMd })
    const keyword = '发布清单'
    const question = '服务端监听哪个端口？'
    const sentence = '阅读器后端端口为 8081。'
    const prefix = '同篇其他段落\r\n🚀' + '甲'.repeat(399)
    const note = put('后端', prefix + sentence)
    put('清单', keyword + '\n同篇重复')
    put('前端', '界面端口 5173')
    put('其他', '其他资料')
    const params = { query: keyword, branchIds: [root] }
    const queries: string[] = []
    const model: OfflineModel = {
      offline: true, model: 'fixture', dim: 2,
      async embed(texts, kind) {
        if (kind === 'query') queries.push(...texts)
        return texts.map(t => new Float32Array(kind === 'query' || t === '同篇重复' ? [1,0] :
          t === sentence ? [3,1] : t === '界面端口 5173' ? [1,1] : t === '其他资料' ? [1,2] : [0,1]))
      }
    }
    let locked = false
    const sent: string[] = []
    const qa = createQaSession({
      getDb: () => db, getRepos: () => repos, lockEpoch: () => 0, isVaultLocked: () => locked,
      getAiStatus: async () => ({ provider: 'openai', model: 'demo', baseUrl: 'https://demo.invalid',
        keyConfigured: true, encryptionAvailable: true }),
      simulate: async body => { sent.push(JSON.stringify(body.sources)) }
    })
    qa.setRole(roleId)
    const mixed = await qa.searchHybrid(params, question, model)
    check(mixed.ok && mixed.candidates.map(c => c.text).join('|') === [keyword,sentence,'界面端口 5173'].join('|'), 'ORDER')
    check(queries.join() === question, 'QUESTION')
    check(mixed.candidates.map(c => c.ref + ':' + c.match).join() === 'S1:keyword,S2:semantic,S3:semantic' &&
      mixed.candidates.every(c => Object.keys(c).sort().join() === 'match,ref,text,title,truncated'), 'LABELS')
    const id = { requestId: mixed.requestId, ref: 'S2' }
    const located = qa.locate(id)
    check(located.ok && located.title === '后端' && located.start === prefix.length &&
      located.end === note.bodyMd.length && located.bodyMd.slice(located.start,located.end) === sentence &&
      mixed.candidates[1].truncated, 'OFFSET')
    const preview = (text: string) => qa.preview({ requestId: id.requestId, question, sources: [{ ref: id.ref, text }] })
    check(!(await preview('同篇其他段落')).ok, 'OUTSIDE')
    const view = await preview('后端端口为 8081')
    check(view.ok && sent.length === 0, 'PREVIEW')
    const done = await qa.confirm(view.previewId)
    check(done.ok && sent.join() === '[{"ref":"S2","text":"后端端口为 8081"}]', 'PAYLOAD')

    const only = await qa.searchHybrid({ ...params, query: '未出现' }, ' ', model)
    check(only.ok && only.candidates.length === 3 && only.candidates.every(c => c.match === 'semantic') &&
      queries.at(-1) === '未出现' && !qa.locate(id).ok, 'KEYWORD')
    const bounded = await qa.searchHybrid({ ...params, query: '其他资料' }, question, model)
    check(bounded.ok && bounded.candidates.map(c => c.text).join() === ['其他资料','同篇重复',sentence].join(), 'LIMIT')
    const unavailable: OfflineModel = { ...model, async embed() { throw Error('模型不可用') } }
    const fallback = await qa.searchHybrid(params, question, unavailable)
    check(fallback.ok && fallback.semanticUnavailable && fallback.candidates.length === 1 &&
      qa.locate({ requestId: fallback.requestId, ref: 'S1' }).ok, 'FALLBACK')

    const newer = () => qa.search({ ...params, query: '界面端口' })
    let latest: ReturnType<typeof newer> | undefined
    const delayed = await qa.searchHybrid(params, question, { ...model, async embed() {
      latest = newer()
      throw Error('旧任务失败')
    } })
    check(!delayed.ok && latest?.ok && qa.locate({ requestId: latest.requestId, ref: 'S1' }).ok, 'RACE')
    const stale = await qa.searchHybrid(params, question, { ...model, async embed(texts, kind) {
      if (kind === 'document') locked = true
      return model.embed(texts, kind)
    } })
    check(!stale.ok, 'LOCK')
    locked = false
    check(!(await qa.searchHybrid(params, '问'.repeat(401), model)).ok, 'LENGTH')
    if (process.env.S30B3_REAL === '1') {
      const real = createOfflineEmbedder(resolve(process.env.SECOND_BRAIN_MODEL_CACHE || 'tmp/embed-probe/.cache'))
      const result = await qa.searchHybrid(params, '阅读器后端端口是多少？', real)
      check(result.ok && result.candidates[0].text === keyword &&
        result.candidates.some(c => c.match === 'semantic' && c.text === sentence) && !network, 'BGE')
    }
    const again = await qa.searchHybrid(params, question, model)
    repos.entries.softDelete(note.id)
    check(again.ok && !qa.locate({ requestId: again.requestId, ref: 'S2' }).ok, 'DELETED')
    put('补充一', keyword + '一')
    put('补充二', keyword + '二')
    const count = queries.length
    const full = await qa.searchHybrid(params, question, model)
    check(full.ok && full.candidates.length === 3 && full.candidates.every(c => c.match === 'keyword') &&
      queries.length === count && !network, 'FULL')
    console.log('PASS S30B3', { checks, network })
  } finally {
    globalThis.fetch = original
    app.close()
  }
}
void run()
