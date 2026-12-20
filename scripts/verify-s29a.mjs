/** S29A：离线核对虚构问答清单。无联网模式、无用户配置入口。 */
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { isDeepStrictEqual as same } from 'node:util'
import { trial } from './fixtures/s29-cases.mjs'

const require = createRequire(import.meta.url)
if (!process.argv.includes('--compiled')) execFileSync(process.execPath,[require.resolve('typescript/bin/tsc'),'-p','tsconfig.verify.json'],{stdio:'inherit'})
const { openAppDatabase } = require('../out/verify/main/db')
const { createQaSession } = require('../out/verify/main/search/qa')
const check = (condition,label) => assert.ok(condition,'CHECK_S29A_' + label)
const target = {provider:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash',
  keyConfigured:true,encryptionAvailable:true}
// 清单和固定指令复核后冻结。更改任一内容须重新审核待发送材料。
const digest = text => createHash('sha256').update(text).digest('hex')
const planHash = '0f8332792764f0ec038ca11676c5b7dda835e53a3485a1b7b86198b77829052b'
const promptHash = 'd7ad01e66197de51171f902f1016a89b0dfce1e3f36e88154091db2fb840395a'
let network = 0
globalThis.fetch = async () => { network++; throw Error('offline') }

// 只回放标准答案，验证正式解析与定位链路。不能据此判定真实模型的语义质量。
async function exercise(row) {
  const { id, question, keyword, sources, facts } = row
  const db = openAppDatabase(':memory:')
  try {
    const { roles, branches, entries } = db.repos
    const roleId = roles.create({name:'演示'}).id
    const branch = branches.create({roleId,name:id}).id
    for (const [i,{text}] of sources.entries()) {
      const entry = entries.create({primaryBranchId:branch,title:'本地标题'+i,bodyMd:text})
      db.db.prepare('UPDATE entry SET created_at=:ts WHERE id=:id').run({id:entry.id,ts:1000-i})
    }
    const expected = {status:facts.length ? 'answered':'insufficient',
      claims:facts.map(([text,ref]) => ({text,refs:[ref]}))}
    const observed = []
    const qa = createQaSession({
      getDb:()=>db.db,getRepos:()=>db.repos,lockEpoch:()=>0,isVaultLocked:()=>false,
      getAiStatus:async()=>target,
      transport:{readApiKey:async()=>'synthetic-only',fetchImpl:async (url,init)=>{
        const body = JSON.parse(init.body)
        observed.push({url,body})
        return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(expected)}}]})
      }}
    })
    qa.setRole(roleId)
    const found = qa.search({query:keyword,branchIds:[branch]})
    check(found.ok && same(found.candidates.map(({ref,text})=>({ref,text})),sources),'SEARCH')
    const request = {question,sources}
    const preview = await qa.preview({requestId:found.requestId,...request})
    check(preview.ok && preview.endpoint === target.baseUrl + '/chat/completions' &&
      preview.model === target.model && preview.question === question && same(preview.sources,sources) &&
      !observed.length,'PREVIEW')
    const result = await qa.confirm(preview.previewId)
    const repeat = await qa.confirm(preview.previewId)
    check(!repeat.ok && observed.length === 1,'ONCE')
    const {url,body} = observed[0]
    const [system] = body.messages
    check(digest(system.content) === promptHash,'PROMPT')
    check(url === preview.endpoint && same(body,{
      model:preview.model, thinking:{type:'disabled'}, max_tokens:1024, temperature:0.2, stream:false, response_format:{type:'json_object'},
      messages:[{role:'system',content:system.content},{role:'user',content:JSON.stringify(request)}]
    }),'PAYLOAD')
    check(result.ok && !result.simulated && same(result.answer,expected),'RESPONSE')
    for (const {ref,text} of sources) {
      const located = qa.locate({requestId:found.requestId,ref})
      check(located.ok && located.bodyMd.slice(located.start,located.end) === text,'LOCATE')
    }
    return {id, count:sources.length, chars:Array.from(system.content + body.messages[1].content).length,
      bytes:Buffer.byteLength(JSON.stringify(body))}
  } finally {
    db.close()
  }
}

async function run(rows) {
  check(same(rows.map(r=>r.id),['A1','A2','A3','B1','B2','B3','B4','B5','B6','B7','B8','B9']),'PLAN')
  check(digest(JSON.stringify(rows)) === planHash,'MANIFEST')
  const details = []
  for (const row of rows) details.push(await exercise(row))
  check(network === 0,'OFFLINE')
  for (const batch of [details.slice(0,3),details.slice(3)]) {
    const sum = key => batch.reduce((n,r)=>n+r[key],0)
    console.log(batch[0].id[0], {cases:batch.length,sources:sum('count'),messageChars:sum('chars'),mockBodyBytes:sum('bytes')})
  }
  console.log('PASS S29A rehearsal, 12 mock sends, network=0')
}

await run(trial)
