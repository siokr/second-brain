/** S28 仅离线评估。由项目根目录运行，模型缺失时失败，不自动下载。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, statSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { notes, cases, manual } from './fixtures/s28-cases.mjs'

const require = createRequire(import.meta.url)
const root = resolve('.')
const self = fileURLToPath(import.meta.url)
if (!process.argv.includes('--child')) {
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.verify.json'], {stdio:'inherit'})
}
const { openAppDatabase } = require(resolve('out/verify/main/db'))
const { createQaSession } = require(resolve('out/verify/main/search/qa'))
const { createLocalEmbedder, SEMANTIC_MODEL_ID } = require(resolve('out/verify/main/search/local-embedder'))
const { semanticSearch, syncSemanticIndex } = require(resolve('out/verify/main/search/semantic'))
const cache = resolve(process.env.SECOND_BRAIN_MODEL_CACHE || 'tmp/embed-probe/.cache')
const folder = join(cache, SEMANTIC_MODEL_ID)
const bytes = readdirSync(folder, { recursive:true }).reduce((n, p) => {
  const file = statSync(join(folder,p))
  return n + (file.isFile() ? file.size : 0)
},0)
let network = 0
globalThis.fetch = async () => { network++; throw Error('禁止远程请求') }
const check = (value, tag) => assert.ok(value, 'CHECK_S28_' + tag)
const methods = ['关键词','语义','混合','人工改词']
const round = n => Number(n.toFixed(2))
const time = () => performance.now()
const rss = () => process.memoryUsage().rss
const top = list => [...new Set(list)].slice(0, 3)

function grade(rows, index) {
  let hit = 0, complete = 0, supported = 0, cited = 0, wrong = 0
  const answerable = rows.filter(r => r.gold.length).length
  for (const { gold, ranks } of rows) {
    const result = ranks[index]
    if (result.some(k => gold.includes(k))) hit++
    if (gold.length && gold.every(k => result.includes(k))) complete++
    // 固定抽取基线：有候选即引用首条原文，空列表弃答。部分依据不算完整。
    if (result.length) {
      cited++
      if (gold.includes(result[0])) supported++
      if (!gold.length) wrong++
    }
  }
  const ms = rows.filter(r => r.kind !== '权限').map(r => r.ms[index]).sort((a,b)=>a-b)
  const percentile = p => round(ms[Math.ceil(p * ms.length)-1])
  return { method:methods[index], hit, complete, answerable, supported, cited, wrong,
    negatives:rows.length-answerable, p50:percentile(.5), p95:percentile(.95) }
}

async function evaluate() {
  check(cases.length >= 20 && cases.every(([,q,g]) => q && g.every(k => Object.hasOwn(notes,k))), 'DATA')
  const original = openAppDatabase(':memory:')
  let projection
  try {
    const { roles, branches, entries } = original.repos
    const roleId = roles.create({name:'演示'}).id
    const branch = branches.create({roleId,name:'范围'}).id
    const outside = branches.create({roleId,name:'未选择'}).id
    const ids = {}
    for (const [key, bodyMd] of Object.entries(notes)) {
      ids[key] = entries.create({primaryBranchId:branch, title:key, bodyMd, security:key === 'meeting' ? 'shared':'public'}).id
    }
    // 固定同一关键词命中多条时的顺序，不依赖时钟粒度或随机条目编号。
    Object.values(ids).forEach((id,index) => original.db.prepare(
      'UPDATE entry SET created_at=:ts WHERE id=:id'
    ).run({id,ts:1000+index}))
    const excluded = '范围外取货标识和后端端口。'
    entries.create({primaryBranchId:outside,title:'outside',bodyMd:excluded})
    let locked = false, revoked = false, epoch = 0
    const session = createQaSession({ getDb:()=>original.db, getRepos:()=>original.repos,
      isVaultLocked:()=>locked, lockEpoch:()=>epoch })
    session.setRole(roleId)
    const allowed = k => !locked && Object.hasOwn(notes,k) && !(revoked && k === 'code')
    const keyword = query => {
      const found = session.search({query,branchIds:[branch]})
      if (locked) {
        check(!found.ok && found.code === 'UNAVAILABLE','LOCK')
        return []
      }
      check(found.ok,'SEARCH')
      return found.candidates.map(c => c.title)
    }
    const model = createLocalEmbedder(cache)
    let documents = 0, queries = 0
    const embedder = { ...model, async embed(texts,kind) {
      if (kind === 'document') {
        for (const text of texts) check(Object.entries(notes).some(([k,v]) => allowed(k) && text.trim() === v),'BOUNDARY')
        documents += texts.length
      } else queries += texts.length
      return model.embed(texts,kind)
    }}
    // S24 的普通搜索在解锁时可搜索敏感内容。先通过真实问答入口投影虚构单段语料，
    // 再把允许的纯正文放进独立内存库，绝不将原库交给语义检索。
    let names
    async function project() {
      projection?.close()
      projection = openAppDatabase(':memory:')
      const r = projection.repos
      const role = r.roles.create({name:'评估'}).id
      const b = r.branches.create({roleId:role,name:'候选'}).id
      names = new Map()
      for (const text of [...Object.values(notes),excluded]) {
        for (const key of keyword(text)) {
          check(allowed(key) && notes[key] === text,'SCOPE')
          const e = r.entries.create({primaryBranchId:b,title:'',bodyMd:text})
          names.set(e.id,key)
        }
      }
      check(names.size === Object.keys(notes).filter(allowed).length,'CORPUS')
      await syncSemanticIndex(projection.db,projection.repos,embedder)
    }
    const before = rss(), start = time()
    await project()
    const cold = round(time()-start)
    const rows = []
    for (const [kind,query,gold,event] of cases) {
      if (event === 'revoke') {
        original.db.prepare("UPDATE entry SET security='strict' WHERE id=:id").run({id:ids.code})
        revoked = true
        await project()
      }
      if (event === 'locked') {
        locked = true
        epoch++
        projection.close()
        projection = null
      }
      const t = time()
      const lexical = keyword(query)
      const u = time()
      const semantic = locked ? [] : (await semanticSearch({
        db:projection.db, repos:projection.repos, vaultLocked:false, embedder, query, limit:3
      })).hits.map(h => names.get(h.entryId))
      const v = time()
      const ranks = [lexical,semantic,top([...lexical,...semantic])]
      const ms = [u-t,v-u,time()-t]
      const w = time()
      ranks.push(keyword(manual.get(query) ?? query))
      ms.push(time()-w)
      check(ranks.every(list => list.length <= 3 && list.every(allowed)), 'ACCESS')
      check(ranks[2].every((key,i) => ranks[2].indexOf(key) === i) &&
        lexical.every((key,i) => ranks[2][i] === key), 'FUSION')
      rows.push({kind,query,gold,ranks,ms})
    }
    check(queries === cases.length-1 && documents === 2*Object.keys(notes).length-1,'INFERENCE')
    check(network === 0,'OFFLINE')
    check(original.db.prepare('SELECT count(*) AS n FROM entry_embedding').get().n === 0,'ORIGINAL')
    const metrics = methods.map((_,i) => grade(rows,i))
    // 独立计分样例：一题仅在第二位命中部分依据、一题误答、一题弃答、一题完整命中。
    const sample = [[['a','b'],['x','a']], [[],['x']], [[],[]], [['b'],['b']]]
    const score = grade(sample.map(([gold,rank]) => ({gold,ranks:[rank],ms:[1]})),0)
    check(score.hit === 2 && score.complete === 1 && score.supported === 1 &&
      score.cited === 3 && score.wrong === 1 && score.answerable === 2 && score.negatives === 2, 'GRADE')
    const result = { model:model.model, bytes, cold, rssDeltaMiB:round((rss()-before)/2**20),
      peakMiB:round(process.resourceUsage().maxRSS/1024), documents, queries, network, metrics, rows }
    return result
  } finally {
    projection?.close()
    original.close()
  }
}

const result = await evaluate()
console.log('PASS S28', JSON.stringify({...result,rows:result.rows.length}))
if (!process.argv.includes('--child')) {
  mkdirSync('tmp',{recursive:true})
  writeFileSync('tmp/s28-results.json', JSON.stringify(result,null,2))
  if (process.argv.includes('--mutate')) prove()
}

// 仅改写项目 tmp 下独立生成的评估副本。必须由指定断言失败，恢复后再跑绿。
function prove() {
  const source = readFileSync(self,'utf8').replaceAll('\r\n','\n').replace("'./fixtures/s28-cases.mjs'", JSON.stringify(new URL('./fixtures/s28-cases.mjs',import.meta.url).href))
  const target = source.slice(0,source.indexOf('function prove()'))
  const dir = mkdtempSync(join(root,'tmp','s28-red-'))
  const copy = join(dir,'evaluation.mjs')
  const edits = [
    ['DATA','async function evaluate() {','async function evaluate() { cases.splice(3)'],
    ['SEARCH','session.setRole(roleId)',"session.setRole('')"],
    ['LOCK','isVaultLocked:()=>locked','isVaultLocked:()=>false'],
    ['SCOPE','branchIds:[branch]','branchIds:[branch,outside]'],
    ['CORPUS','names.set(e.id,key)',"if (key !== 'bike') names.set(e.id,key)"],
    ['BOUNDARY',"title:'',bodyMd:text","title:'',bodyMd:excluded"],
    ['ACCESS','const ranks = [lexical,semantic,','const ranks = [lexical,[...semantic,"outside"],'],
    ['FUSION','top([...lexical,...semantic])','top(semantic)'],
    ['INFERENCE','queries += texts.length','queries += 0'],
    ['OFFLINE','const original = openAppDatabase','await fetch().catch(()=>{}); const original = openAppDatabase'],
    ['ORIGINAL','    check(original.db.prepare(', '    await syncSemanticIndex(original.db,original.repos,model)\n    check(original.db.prepare('],
    ['GRADE','gold.every(k => result.includes(k))','gold.some(k => result.includes(k))']
  ]
  try {
    for (const [tag,from,to] of edits) {
      assert.equal(target.split(from).length,2,tag)
      writeFileSync(copy,target.replace(from,to))
      const child = spawnSync(process.execPath,[copy,'--child'],{encoding:'utf8',timeout:45000,windowsHide:true})
      if (child.error) throw child.error
      assert.equal(child.status,1,tag)
      assert.equal(child.stderr.match(/AssertionError \[ERR_ASSERTION\]: CHECK_S28_(\w+)/)?.[1],tag,child.stderr.slice(0,900))
      console.log('RED',tag)
    }
    execFileSync(process.execPath,[self,'--child'],{stdio:'inherit'})
    console.log('PASS S28 mutations ' + edits.length + '/' + edits.length)
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
}
