/** 仅使用虚构样本与本机缓存。项目根目录运行 node scripts/verify-s31a.mjs [--mutate]。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { cases, notes } from './fixtures/s28-cases.mjs'

const require = createRequire(import.meta.url)
if (!process.argv.includes('--child')) {
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.verify.json'], { stdio: 'inherit' })
}
const { openAppDatabase } = require(resolve('out/verify/main/db'))
const { createQaSession } = require(resolve('out/verify/main/search/qa'))
const { createOfflineEmbedder } = require(resolve('out/verify/main/search/local-embedder'))
const model = createOfflineEmbedder(resolve(process.env.SECOND_BRAIN_MODEL_CACHE || 'tmp/embed-probe/.cache'))
const check = (ok, tag) => assert.ok(ok, 'CHECK_S31A_' + tag)
let network = 0
globalThis.fetch = async () => { network++; throw Error('离线评估') }

// 金标准是能支持结论的完整事实。相同笔记中的无关段落不能得分。
const facts = {
  archive: '旧版数据保留在归档目录。',
  tail: '北馆应急电源存放在二层西柜。',
  south: '南馆应急电源存放在一层东柜。',
  socket: '阅读器后端端口为 8081。',
  close: '北馆闭馆时间是下午六点。'
}
const extraNotes = {
  ...facts,
  archive: '迁移前先备份。\n\n' + facts.archive + '\n迁移后核对记录。',
  tail: '📘巡检完成'.repeat(80) + facts.tail
}
// 第五列是手填关键词。末题刻意让关键词优先占用正确笔记的错误段落。
const extra = [
  ['多段', '旧版数据归档在哪里？', ['archive'], null, '端口'],
  ['长段尾部', '北馆应急电源', ['tail']],
  ['长段改写', '北馆的应急电源放在哪里？', ['tail']],
  ['相似', '南馆应急电源', ['south']],
  ['多资料', '南馆和北馆的应急电源分别放在哪里？', ['south','tail']],
  ['无答案', '北馆的开馆时间是几点？', []],
  ['同篇干扰', '旧版数据归档在哪里？', ['archive'], null, '迁移前']
]

function score(gold, ranks) {
  const supports = ranks.map(r => gold.includes(r.key) && r.support)
  return {
    hit: supports.some(Boolean),
    complete: gold.length > 0 && gold.every(k => ranks.some(r => r.key === k && r.support)),
    first: supports[0] ?? false,
    missing: gold.filter(k => !ranks.some(r => r.key === k && r.support))
  }
}

function summarize(rows, method) {
  const count = test => rows.filter(row => test(row[method], row)).length
  const times = rows.filter(r => r.kind !== '权限').map(r => r[method].ms).sort((a,b) => a-b)
  const pct = p => times[Math.ceil(times.length * p) - 1]
  return {
    answerable: count((_,r) => r.gold.length), hit: count(x => x.hit), complete: count(x => x.complete),
    supported: count(x => x.first), cited: count(x => x.ranks.length),
    distractors: count((x,r) => r.kind === '无答案' && x.ranks.length),
    negatives: count((_,r) => r.kind === '无答案'),
    denied: count((_,r) => !!r.event), degraded: count(x => x.degraded),
    p50: pct(.5), p95: pct(.95)
  }
}

async function evaluate(name, corpus, truth, questions) {
  const db = openAppDatabase(':memory:')
  try {
    const { roles, branches, entries } = db.repos
    const role = roles.create({ name: '演示' }).id
    const branch = branches.create({ roleId: role, name: '范围' }).id
    const outside = branches.create({ roleId: role, name: '未选择' }).id
    const ids = {}
    for (const [i,[key,bodyMd]] of Object.entries(corpus).entries()) {
      const { id } = entries.create({ primaryBranchId: branch, title: key, bodyMd,
        security: key === 'meeting' ? 'shared' : 'public' })
      ids[key] = id
      db.db.prepare('UPDATE entry SET created_at=? WHERE id=?').run(1000+i,id)
    }
    entries.create({ primaryBranchId: outside, title: 'outside', bodyMd: '范围外取货标识和后端端口。' })
    let locked = false, revoked = false, boundary = true
    const allowed = key => !locked && Object.hasOwn(corpus,key) && !(revoked && key === 'code')
    const qa = createQaSession({ getDb: () => db.db, getRepos: () => db.repos,
      isVaultLocked: () => locked, lockEpoch: () => Number(locked) })
    qa.setRole(role)
    const writes = () => db.db.prepare('SELECT total_changes() AS n').get().n
    const rows = []
    for (const [index,[kind,question,gold,event,keyword]] of questions.entries()) {
      if (event === 'revoke') {
        db.db.prepare("UPDATE entry SET security='strict' WHERE id=?").run(ids.code)
        revoked = true
      }
      if (event === 'locked') locked = true
      const input = { query: keyword ?? question, branchIds: [branch] }
      const row = { id: name + (index+1), kind, gold, event }
      const before = writes()
      for (const method of ['keyword','hybrid']) {
        let embedded = false
        const guarded = { ...model, async embed(texts, type, guard) {
          boundary = !locked && texts.every(t => type === 'query' ? t === question :
            t.length && Object.keys(corpus).some(k => allowed(k) && corpus[k].includes(t)))
          if (!boundary) throw Error('越界')
          embedded = true
          return model.embed(texts,type,guard)
        }}
        const start = performance.now()
        const result = method === 'keyword' ? qa.search(input) : await qa.searchHybrid(input,question,guarded)
        const ms = Number((performance.now()-start).toFixed(3))
        check(!network,'OFFLINE')
        check(boundary,'BOUNDARY')
        check(locked ? !result.ok && result.code === 'UNAVAILABLE' : result.ok,'STATE')
        const candidates = result.ok ? result.candidates : []
        check(candidates.length <= 3 && new Set(candidates.map(c => c.title)).size === candidates.length,'LIMIT')
        const ranks = candidates.map(({title:key,ref,text,match,truncated}, i) => {
          check(allowed(key),'ACCESS')
          const loc = qa.locate({ requestId: result.requestId, ref })
          check(loc.ok && loc.title === key && loc.bodyMd === corpus[key] &&
            loc.bodyMd.slice(loc.start,loc.end) === text && text.length && Array.from(text).length <= 400,'LOCATE')
          if (method === 'hybrid') {
            const prior = row.keyword.ranks[i]
            check(prior ? match === 'keyword' && key === prior.key && loc.start === prior.start &&
              loc.end === prior.end : match === 'semantic','ORDER')
          }
          return { key, match, start: loc.start, end: loc.end, truncated, support: text.includes(truth[key]) }
        })
        check(method !== 'hybrid' || ranks.length >= row.keyword.ranks.length,'PREFIX')
        check(writes() === before,'READONLY')
        const degraded = !!result.semanticUnavailable
        check(method !== 'hybrid' || locked || row.keyword.ranks.length === 3 || embedded || degraded,'MODEL')
        const grade = score(gold,ranks)
        const misses = grade.missing.map(k => [k, ranks.some(r => r.key === k) ? '同篇片段缺少事实' :
          method === 'keyword' ? '原输入未命中标准来源' : degraded ? '模型不可用' : !ranks.length ? '无候选达到语义阈值' : '标准来源未进前三'])
        row[method] = { ms, ranks, degraded, ...grade, misses }
      }
      rows.push(row)
    }
    qa.clear()
    return { rows, keyword: summarize(rows,'keyword'), hybrid: summarize(rows,'hybrid') }
  } finally { db.close() }
}

// 独立评分反例：同篇错段、部分找齐、无答案干扰、权限拒绝不可混算。
const probe = score(['a','b'], [{key:'b',support:false},{key:'a',support:true}])
check(probe.hit && !probe.complete && !probe.first && probe.missing.join() === 'b','GRADE')
const empty = { ranks: [], ms: 0 }
const sample = summarize([{kind:'无答案',gold:[],x:{...empty,ranks:[{}]}},
  {kind:'权限',event:'locked',gold:[],x:empty}], 'x')
check(sample.distractors === 1 && sample.denied === 1 && sample.cited === 1 && !sample.supported,'NEGATIVE')
const base = await evaluate('B',notes,notes,cases)
const extended = await evaluate('E',extraNotes,facts,extra)
const report = { network, model: model.model, base, extended }
if (!process.argv.includes('--child')) {
  mkdirSync('tmp',{recursive:true})
  writeFileSync('tmp/s31a-results.json', JSON.stringify(report,null,2))
}
for (const group of [base,extended]) console.log(JSON.stringify({keyword:group.keyword,hybrid:group.hybrid}))
check(!base.hybrid.degraded && !extended.hybrid.degraded,'DEGRADED')
check(base.hybrid.answerable === 20 && base.hybrid.negatives === 4 && base.hybrid.denied === 2 &&
  extended.rows.length === 7 && extended.hybrid.answerable === 6,'DATA')
check(base.hybrid.hit >= 19,'HIT')
check(base.rows.filter(r => r.event).every(r => !r.keyword.ranks.length && !r.hybrid.ranks.length),'DENIED')
check(extended.rows[1].keyword.ranks.some(r => r.key === 'tail' && r.truncated && r.support) &&
  extended.rows[0].hybrid.hit && extended.rows[4].hybrid.complete,'EXTENDED')
console.log('PASS S31A',base.rows.length,extended.rows.length,'network',network)
if (process.argv.includes('--mutate')) await import('./lib/mutate-s31a.mjs')
