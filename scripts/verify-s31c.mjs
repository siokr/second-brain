/** S31C：每档独立 Node 进程、内存 SQLite、正式问答检索、本地缓存。 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const sizes = [100,500,1000,3000]
const self = fileURLToPath(import.meta.url)
const check = (value, tag) => assert.ok(value, 'CHECK_S31C_' + tag)
const now = () => performance.now()
const round = x => Number(x.toFixed(2))
const rss = () => round(process.memoryUsage().rss / 2**20)

async function run(size) {
  let network = 0
  globalThis.fetch = async () => { network++; throw Error('仅限本机') }
  const { openAppDatabase } = require(resolve('out/verify/main/db'))
  const { createQaSession } = require(resolve('out/verify/main/search/qa'))
  const { createOfflineEmbedder } = require(resolve('out/verify/main/search/local-embedder'))
  const model = createOfflineEmbedder(resolve(process.env.SECOND_BRAIN_MODEL_CACHE || 'tmp/embed-probe/.cache'))
  const { db, repos, close } = openAppDatabase(':memory:')
  try {
    const role = repos.roles.create({ name: '演示' }).id
    const other = repos.roles.create({ name: '其他' }).id
    const branch = repos.branches.create({ roleId: role, name: '资料' }).id
    const fact = '旧版数据保留在归档目录。'
    const question = '旧版数据归档在哪里？'
    const input = { query: question, branchIds: [branch] }
    const bodies = new Set()
    let target
    db.transaction(() => {
      for (let i = 0; i < size; i++) {
        const bodyMd = i === 0 ? fact : '第' + String(i).padStart(4,'0') + '次巡检，北馆照明设备正常。'
        bodies.add(bodyMd)
        const entry = repos.entries.create({ primaryBranchId: branch, title: '演示' + i, bodyMd })
        if (!i) target = entry.id
        db.prepare('UPDATE entry SET created_at=? WHERE id=?').run(i+1,entry.id)
      }
    })
    const baselineMiB = rss()
    const writes = () => db.prepare('SELECT total_changes() AS n').get().n
    const initial = writes()
    let locked = false, epoch = 0
    const qa = createQaSession({ getDb: () => db, getRepos: () => repos,
      isVaultLocked: () => locked, lockEpoch: () => epoch })
    qa.setRole(role)
    const start = now()
    const lexical = qa.search(input)
    const keywordMs = round(now()-start)
    check(lexical.ok && !lexical.candidates.length,'KEYWORD')

    // 不预热模型。第一次查询包含加载与首次推理，后两次复用模型但重新计算正文向量。
    let loadMs
    async function measure() {
      const seen = new Set()
      let documents = 0
      const observed = { ...model, async embed(texts,kind,guard) {
        if (kind === 'document') {
          documents += texts.length
          for (const text of texts) seen.add(text)
        }
        const began = now()
        return model.embed(texts,kind,() => {
          guard()
          loadMs ??= round(now()-began)
        })
      }}
      const began = now()
      const result = await qa.searchHybrid(input,question,observed)
      const ms = round(now()-began)
      check(!network,'OFFLINE')
      check(result.ok && !result.semanticUnavailable && loadMs !== undefined,'MODEL')
      check(documents === size && seen.size === size && [...seen].every(t => bodies.has(t)),'COVERAGE')
      const source = result.candidates.find(c => c.text === fact && c.match === 'semantic')
      check(source,'HIT')
      const ref = {requestId:result.requestId,ref:source.ref}
      const loc = qa.locate(ref)
      check(loc.ok && loc.bodyMd.slice(loc.start,loc.end) === fact,'LOCATE')
      check(writes() === initial,'READONLY')
      return {ms,ref}
    }
    const cold = await measure()
    const warm = [await measure(),await measure()]
    const previous = warm[1].ref
    const stops = {}
    // 取消排在调用之前，下一次事件循环才可执行。其他失效在首批真实推理启动后触发。
    async function interrupt(name,action) {
      let handled, queued, batches = 0, later = 0
      function invalidate() {
        handled = now()
        action()
      }
      const observed = { ...model, async embed(texts,kind,guard) {
        if (handled !== undefined) later++
        const pending = model.embed(texts,kind,guard)
        if (kind === 'document' && ++batches === 1 && name !== 'cancel') {
          queued = now()
          setImmediate(invalidate)
        }
        return pending
      }}
      const began = now()
      if (name === 'cancel') {
        queued = began
        setImmediate(invalidate)
      }
      const result = await qa.searchHybrid(input,question,observed)
      const end = now()
      check(!network,'OFFLINE')
      check(handled !== undefined && !result.ok && result.code === 'UNAVAILABLE',name.toUpperCase())
      check(!later && batches <= 1 && (name === 'cancel' || batches === 1),'STOP')
      check(!qa.locate(previous).ok,'STALE')
      stops[name] = { queuedMs: round(queued-began), dispatchMs: round(handled-queued), settleMs: round(end-handled),
        totalMs: round(end-queued), batches }
    }
    await interrupt('cancel',() => qa.clear())
    await interrupt('batch',() => qa.clear())
    await interrupt('lock',() => { locked = true; epoch++ })
    locked = false
    await interrupt('role',() => { qa.setRole(other); qa.setRole(role) })
    await interrupt('revoke',() => {
      db.prepare("UPDATE entry SET security='strict' WHERE id=?").run(target)
    })
    const after = qa.search({ ...input,query:fact })
    check(after.ok && !after.candidates.length && writes() === initial+1,'REVOKED')
    qa.clear()
    return { size,keywordMs,loadMs,coldMs:cold.ms,warmMs:warm.map(x=>x.ms),
      baselineMiB,peakMiB:round(process.resourceUsage().maxRSS/1024),stops,network }
  } finally { close() }
}

if (process.argv.includes('--child')) {
  console.log(JSON.stringify(await run(Number(process.argv.at(-1)))))
} else {
  execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),'-p','tsconfig.verify.json'],{stdio:'inherit'})
  mkdirSync('tmp',{recursive:true})
  const results = []
  for (const n of sizes) {
    const data = execFileSync(process.execPath,['--disable-warning=ExperimentalWarning',self,'--child',String(n)],
      {encoding:'utf8',windowsHide:true})
    results.push(JSON.parse(data))
    console.log(data.trim())
  }
  writeFileSync('tmp/s31c-results.json',JSON.stringify(results,null,2))
  console.log('PASS S31C',sizes)
  if (process.argv.includes('--mutate')) await import('./lib/mutate-s31c.mjs')
}
