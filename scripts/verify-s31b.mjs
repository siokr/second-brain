/** 真实离线 BGE + 隔离 Electron。仅在应用副本中模拟 HTTP。 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { withQaApp, answer } from './fixtures/s26c-qa.mjs'
import { openQaSend } from './fixtures/qa-send-ui.mjs'
import { installQaMock } from './fixtures/qa-offline.mjs'
import { mutateQaUi } from './lib/mutate-qa-ui.mjs'
import kit from './fixtures/s24-search-ui-kit.cjs'

process.env.SECOND_BRAIN_MODEL_CACHE = resolve(process.env.SECOND_BRAIN_MODEL_CACHE || 'tmp/embed-probe/.cache')
const question = '旧版数据归档在哪里？'
const archive = '旧版数据保留在归档目录。'
const label = process.argv[2]
const edits = {
  DEFAULT: ['included: item.match !== "semantic"', 'included: props.candidates.length > 1 || item.match !== "semantic"'],
  LABEL: ['unref(qaMatchLabel)(row.match)', '"关键词命中"'],
  READ: ['toDisplayString(row.text)', 'toDisplayString(row.title)'],
  OMIT: ['sources: selected.value.map', 'sources: rows.value.map'],
  BOTH: ['toDisplayString(previewLabel(item.ref))', 'toDisplayString("语义相关")'],
  REF: ['props.candidates.find((item) => item.ref === refId)', 'props.candidates[preview.value.sources.findIndex(s => s.ref === refId)]'],
  EMPTY: ['included: item.match !== "semantic"', 'included: props.candidates.length === 1 || item.match !== "semantic"'],
  PLAIN: ['included: item.match !== "semantic"', 'included: item.match === "keyword"'],
  WIRE: ['question: input.question,', 'question: input.question, match: "semantic",'],
  SOURCE: ['source.value.bodyMd.slice(source.value.start, source.value.end)', '"错段"']
}
if (label === '--mutate') mutateQaUi('s31b',Object.keys(edits))
else await withQaApp(verify,instrument)

function instrument(app) {
  installQaMock(app)
  const file = join(app,'main/index.js')
  const expected = { question, sources: [{ ref:'S2', text:archive }] }
  // 模拟服务只接受原始问题和人工保留的第二段。多传字段或夹带第一段均报错。
  let main = readFileSync(file,'utf8')
  const anchor = 'const payload = JSON.parse(init.body)'
  assert.equal(main.split(anchor).length,2)
  main = main.replace(anchor,anchor + `;
    if (!require('node:util').isDeepStrictEqual(JSON.parse(payload.messages[1].content),${JSON.stringify(expected)}))
      throw Error('unexpected body')
  `).replace("text: '阅读器后端端口为 8081。'",'text: sources[0].text')
  writeFileSync(file,main)
  if (!label) return
  const dir = join(app,'renderer/assets')
  const target = label === 'WIRE' ? file : join(dir,readdirSync(dir).find(f => /^index-.*\.js$/.test(f)))
  const src = readFileSync(target,'utf8')
  const start = label === 'WIRE' ? 0 : src.indexOf('// renderer/src/components/QaSendPanel.vue')
  const end = label === 'WIRE' ? src.length : src.indexOf('// renderer/src/components/QaPanel.vue',start)
  assert.ok(start >= 0 && end > start)
  const block = src.slice(start,end)
  const [from,to] = edits[label]
  assert.equal(block.split(from).length,2,from)
  writeFileSync(target,src.slice(0,start)+block.replace(from,to)+src.slice(end))
}

async function verify(cdp) {
  const {read,press,enter,check,until,capture} = await openQaSend(cdp,label,'S31B')
  const choose = async () => {
    await press('qa-submit')
    await kit.wait(cdp,"!!__t('qa-prepare')",'RESULT',15000)
    await press('qa-prepare')
    await until("!!__t('qa-review')",'PICK')
  }
  const review = async () => {
    await press('qa-review')
    await until("!!__t('qa-confirm')",'PREVIEW')
  }
  const checked = "__ta('qa-include').map(e=>e.checked).join()"
  const badges = "__ta('qa-preview-match').map(e=>e.innerText).join()"
  await enter('qa-question',question)
  await enter('qa-query','端口')
  await choose()
  await check(checked+"==='true' && __t('qa-choice-match').innerText==='关键词命中'",'PLAIN')
  await press('qa-cancel')
  await press('qa-semantic')
  await enter('qa-query','')
  await choose()
  await check("__ta('qa-include').every(e=>!e.checked) && __t('qa-count').innerText.startsWith('已选 0 /') && __t('qa-review').disabled",'EMPTY')
  await capture('empty')
  await press('qa-cancel')
  await enter('qa-query','端口')
  await choose()
  await check(checked+"==='true,false' && __t('qa-count').innerText==='已选 1 / 2 个片段'",'DEFAULT')
  await check("__ta('qa-choice-match').map(e=>e.innerText).join()==='关键词命中,语义相关'",'LABEL')
  await check("__t('qa-unselected')?.textContent==="+kit.J(archive),'READ')
  await capture('select')
  await review()
  await check("__ta('qa-send-passage').length===1 && __t('qa-send-passage').textContent==="+kit.J(answer),'OMIT')
  await press('qa-revise')
  await read("__ta('qa-include')[1].click(); true")
  await review()
  await check(badges+"==='关键词命中,语义相关' && __t('qa-preview-status').innerText.includes('2 个片段')",'BOTH')
  await capture('preview')
  await press('qa-revise')
  await press('qa-include')
  await review()
  await check(badges+"==='语义相关' && __t('qa-send-passage').parentElement.innerText.includes('[S2]')",'REF')
  await press('qa-confirm')
  await until("!!__t('qa-ref') || !!__t('qa-send-error')",'RESPONSE')
  await check("__t('qa-ref')?.dataset.ref==='S2'",'WIRE')
  await press('qa-ref')
  await until("!!__t('qa-source-highlight')",'LOCATED')
  await check("__t('qa-source-highlight').innerText==="+kit.J(archive),'SOURCE')
  assert.deepEqual(cdp.consoleErrors,[])
  console.log('PASS S31B Electron',kit.state.checks)
}
