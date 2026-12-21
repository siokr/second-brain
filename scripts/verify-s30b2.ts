/** 真实 SQLite、可控的异步嵌入器，另用 --model 检查缓存中的真实 BGE。 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { openAppDatabase } from '../main/db'
import { createQaSession } from '../main/search/qa'
import { createOfflineEmbedder, SEMANTIC_MODEL_ID, SemanticModelError } from '../main/search/local-embedder'
import { rankQaCorpus } from '../main/search/qa-semantic'

let checks = 0
function check(ok: unknown, tag: string): asserts ok {
  assert.ok(ok, 'CHECK_S30B2_' + tag)
  checks++
}
async function rejected(task: Promise<unknown>, pattern: RegExp) {
  try { await task; return false } catch (err) { return err instanceof Error && pattern.test(err.message) }
}

async function run() {
  const app = openAppDatabase(':memory:')
  const { db, repos } = app
  const original = globalThis.fetch
  let network = 0
  globalThis.fetch = async () => { network++; throw Error('禁止联网') }
  mkdirSync('tmp', { recursive: true })
  const dir = mkdtempSync(resolve('tmp/s30b2-'))
  try {
    const roleId = repos.roles.create({ name: '工作' }).id
    const other = repos.roles.create({ name: '其他' }).id
    const branch = repos.branches.create({ roleId, name: '演示分支' }).id
    const add = (bodyMd: string) => repos.entries.create({ primaryBranchId: branch, bodyMd,
      title: '排除标题', fields: { hidden: '排除字段' } })
    let locked = false
    const qa = createQaSession({ getDb: () => db, getRepos: () => repos, lockEpoch: () => 0, isVaultLocked: () => locked })
    qa.setRole(roleId)
    const open = () => qa.openCorpus({ query: '  后端端口  ', branchIds: [branch] })!
    const seen: string[] = []
    const batches: number[] = []
    const scores: Record<string, number[]> = {
      '一般': [3,4], '较好': [4,3], '最佳': [8,0], '较差': [2,3], '不足': [1,3], '次佳': [12,5]
    }
    const fake: ReturnType<typeof createOfflineEmbedder> = {
      offline: true, model: 'test', dim: 2,
      async embed(texts, kind) {
        seen.push(...texts)
        if (kind === 'query') return [new Float32Array([1,0])]
        batches.push(texts.length)
        return texts.map(t => new Float32Array(scores[t] ?? [0,1]))
      }
    }
    const empty = await rankQaCorpus(open(), fake)
    check(!empty.length && !seen.length, 'EMPTY')
    const item = add('一般\n最佳\n较好')
    add('次佳')
    add('较差')
    add('不足')
    add(Array(12).fill('无关').join('\n'))
    db.prepare("INSERT INTO entry(id,primary_branch_id,security,title,body_md,created_at,updated_at) VALUES ('hidden',:branch,'strict','隐藏','排除正文',1,1)").run({branch})
    const changes = () => db.prepare('SELECT total_changes() AS n').get<{n:number}>()!.n
    const before = changes()
    const hits = await rankQaCorpus(open(), fake)
    check(seen[0] === '后端端口' && seen.length === 19 && !seen.some(t => t.includes('排除')), 'INPUT')
    check(batches.join() === '16,2', 'BATCH')
    check(hits.map(x => x.text).join() === '最佳,次佳,较差' && hits[0].entryId === item.id &&
      hits[0].score === 1 && hits[0].start === 3 && hits[0].end === 5, 'RANK')
    check(!hits.some(h => Object.values(h).some(x => typeof x === 'object')) && changes() === before, 'TRANSIENT')
    add('较好')
    check((await rankQaCorpus(open(), fake)).length === 3, 'LIMIT')
    check(await rejected(rankQaCorpus(open(), { ...fake, offline: false } as unknown as typeof fake), /离线/), 'POLICY')
    check(await rejected(rankQaCorpus(open(), { ...fake, embed: async () => [new Float32Array([NaN,1])] }), /向量无效/), 'FINITE')
    check(await rejected(rankQaCorpus(open(), { ...fake, embed: async () => [] }), /数量不符/), 'SHAPE')

    // 在最后一批进入推理之后失效，不能靠下一轮迭代碰巧拦住。
    const pending = async (invalidate: () => void, reason: RegExp, at: 'query' | 'document') => {
      let calls = 0
      const task = rankQaCorpus(open(), { ...fake, async embed(texts, kind) {
        calls++
        if (kind === at && (kind === 'query' || texts.length < 16)) invalidate()
        return fake.embed(texts, kind)
      } })
      return await rejected(task, reason) && calls === (at === 'query' ? 1 : 3)
    }
    check(await pending(() => qa.clear(), /取消/, 'query'), 'CANCEL')
    check(await pending(() => { locked = true }, /失效/, 'document'), 'LOCK')
    locked = false
    check(await pending(() => { qa.setRole(other); qa.setRole(roleId) }, /取消/, 'document'), 'ROLE')
    check(await pending(() => repos.entries.softDelete(item.id), /数据已变化/, 'document'), 'WRITE')
    seen.length = 0
    const fresh = await rankQaCorpus(open(), fake)
    check(!fresh.some(h => h.entryId === item.id) && seen.includes('较好') && !seen.includes('最佳'), 'FRESH')

    const missing = createOfflineEmbedder(dir)
    const unavailable = await rankQaCorpus(open(), missing).catch(err => err)
    const partial = resolve(dir, SEMANTIC_MODEL_ID)
    mkdirSync(partial, { recursive: true })
    writeFileSync(resolve(partial, 'config.json'), '{}')
    const incomplete = await rankQaCorpus(open(), missing).catch(err => err)
    check(unavailable instanceof SemanticModelError && incomplete instanceof SemanticModelError && network === 0, 'OFFLINE')
    if (process.argv.includes('--model') || process.env.S30B2_REAL === '1') {
      const model = createOfflineEmbedder(resolve(process.env.SECOND_BRAIN_MODEL_CACHE || 'tmp/embed-probe/.cache'))
      const originalNote = add('阅读器后端端口为 8081。')
      const actual = await rankQaCorpus(open(), model)
      check(actual[0]?.entryId === originalNote.id && network === 0, 'BGE')
      check(await rejected(model.embed(['测试'], 'query', () => { throw Error('已取消') }), /已取消/), 'LOAD_GUARD')
    }
    console.log('PASS S30B2', { checks, network, real: process.argv.includes('--model') || process.env.S30B2_REAL === '1' })
  } finally {
    globalThis.fetch = original
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
void run()
