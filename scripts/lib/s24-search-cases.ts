/**
 * S24 验收 · 检索阶段：锁定态只搜可见、阈值/排序/limit/范围、D51 一条与两条一致、
 * 解锁态敏感条目临时嵌入但不落盘、再锁定后不残留。
 */
import { search } from '../../main/search/index'
import { collectExport } from '../../main/export/collect'
import {
  semanticSearch,
  SEMANTIC_EMPTY_QUERY_MESSAGE,
  SEMANTIC_INCOMPLETE_SUFFIX,
  SEMANTIC_NO_HIT_MESSAGE
} from '../../main/search/semantic'
import { assert, close, equal, hitIds, sortIds, type S24Context } from './s24-verify-kit'

export async function runSearchCases(ctx: S24Context): Promise<void> {
  const { repos, vault, password, fake, ids, rowIds, hasSecret, searchOpts } = ctx
  const { role, plain, shared, enc, p1, p2, pChild, s1, p3, later, enc1, strict1, legacy } = ids
  const visibleIds = [p1, p2, pChild, s1, p3, later]

  /* ── 锁定态：可见条目语义排序 / 阈值 / limit / 范围 ─────── */
  vault.lock()
  const bundle = collectExport({ repos, vaultLocked: true, scope: { kind: 'all' }, appVersion: 'demo' })
  equal(sortIds(bundle.entries.map((entry) => entry.id)), sortIds(visibleIds), '锁定导出排除公开分支内的敏感条目')
  const keyword = search({ repos, vaultLocked: true, query: 'S24-LEGACY-MARKER' })
  equal([keyword.hits.length, keyword.scanned, keyword.complete], [0, 6, false], '关键词锁定时排除公开分支内敏感条目和数量')
  fake.reset()
  const locked = await semanticSearch(searchOpts({ query: '抽卡' }))
  equal(hitIds(locked.hits), [p1, pChild, p2, s1], '锁定语义命中按相似度降序（同分新到旧）')
  for (const [i, expected] of [1, 0.8, 0.8, 0.6].entries()) close(locked.hits[i]!.score!, expected, `锁定命中第 ${i + 1} 名分数`)
  for (const hit of locked.hits) {
    equal(hit.match, 'semantic', '语义命中 match')
    equal(hit.matchedIn, ['semantic'], '语义命中 matchedIn')
    assert(typeof hit.score === 'number' && hit.score >= 0 && hit.score <= 1, 'score 在 0–1')
    assert(Boolean(hit.title) && hit.branchPath.length > 0 && hit.roleName === '我自己', '命中带标题/分支路径/角色名')
  }
  equal(locked.scanned, 6, '锁定 scanned 只计实际比较的可见条目')
  equal(locked.complete, false, '锁定 complete=false（有敏感内容未参与）')
  equal(Object.keys(locked).sort(), ['complete', 'hits', 'message', 'scanned'], '结果结构只有四项')
  assert(!('skippedEntries' in locked) && !('skippedBranches' in locked), '结果不带敏感数量字段')
  equal(locked.message, '找到 4 条，但有内容因保险库锁定或读不出来没有搜到，解锁后重试。', '锁定命中提示同关键词口径')
  assert(!/\d/.test(locked.message.replace(/^找到 \d+ 条/, '')), '缺口提示里除命中数外没有数字')
  assert(!hasSecret(locked), '锁定结果不含敏感文本标记')
  assert(![enc1, strict1, legacy].some((id) => JSON.stringify(locked).includes(id)), '锁定结果不含敏感条目 id')
  equal(fake.documentTexts().length, 0, '锁定检索不嵌入任何文档')
  assert(!hasSecret(fake.allTexts()), '锁定检索的嵌入调用不含敏感文本')

  const high = await semanticSearch(searchOpts({ query: '抽卡', minScore: 0.7 }))
  equal(hitIds(high.hits), [p1, pChild, p2], 'minScore=0.7 过滤掉 0.6 的条目')
  const veryHigh = await semanticSearch(searchOpts({ query: '抽卡', minScore: 0.95 }))
  equal(hitIds(veryHigh.hits), [p1], 'minScore=0.95 只留最高分')
  const low = await semanticSearch(searchOpts({ query: '抽卡', minScore: 0.2 }))
  equal(hitIds(low.hits), [p1, pChild, p2, s1, p3], 'minScore=0.2 纳入 0.3 的低分条目')
  const noneThreshold = await semanticSearch(searchOpts({ query: '抽卡', minScore: 1.01 }))
  equal(noneThreshold.hits, [], '阈值高于满分 → 无结果')
  equal(noneThreshold.message, SEMANTIC_NO_HIT_MESSAGE + SEMANTIC_INCOMPLETE_SUFFIX, '无结果且有缺口时说明原因')
  equal(noneThreshold.complete, false, '阈值过滤不改变 complete')
  const limited = await semanticSearch(searchOpts({ query: '抽卡', limit: 2 }))
  equal(hitIds(limited.hits), [p1, pChild], 'limit=2 截断')

  fake.reset()
  const noHitLocked = await semanticSearch(searchOpts({ query: '体检' }))
  equal(noHitLocked.hits, [], '锁定且无可比可见结果 → 空（敏感明文遗留被挡）')
  equal(noHitLocked.scanned, 6, '无命中时 scanned 仍是实际比较数')
  equal(noHitLocked.complete, false, '锁定无结果仍标不完整')
  equal(noHitLocked.message, SEMANTIC_NO_HIT_MESSAGE + SEMANTIC_INCOMPLETE_SUFFIX, '锁定无结果文案')
  equal(fake.documentTexts().length, 0, '未迁移的敏感明文（锁定时仓储可读）也不送去嵌入')
  assert(!hasSecret(fake.allTexts()), '锁定查询不嵌入敏感明文')

  fake.reset()
  const empty = await semanticSearch(searchOpts({ query: '   ' }))
  equal(empty, { hits: [], scanned: 0, complete: true, message: SEMANTIC_EMPTY_QUERY_MESSAGE }, '空查询不检索')
  equal(fake.calls.length, 0, '空查询不调用嵌入器')

  const sharedOnly = await semanticSearch(searchOpts({ query: '抽卡', branchIds: [shared] }))
  equal(hitIds(sharedOnly.hits), [s1], 'branchIds 限定只看共享分支')
  equal(sharedOnly.scanned, 1, '限定分支 scanned 只计该范围')
  equal(sharedOnly.complete, true, '范围内无敏感内容 → complete=true')
  equal(sharedOnly.message, '找到 1 条。', '范围内完整时用普通提示')
  const plainTree = await semanticSearch(searchOpts({ query: '抽卡', branchIds: [plain] }))
  equal(hitIds(plainTree.hits), [p1, pChild, p2], 'branchIds 含子孙分支，排除共享/敏感分支')
  equal(plainTree.scanned, 5, 'plain 子树 scanned = plain 4 + 子分支 1（不含敏感遗留）')
  equal(plainTree.complete, false, 'plain 子树里有敏感条目未参与 → complete=false')
  const encOnly = await semanticSearch(searchOpts({ query: '抽卡', branchIds: [enc] }))
  equal(encOnly.hits, [], '仅敏感分支锁定时无命中')
  equal(encOnly.scanned, 0, '锁定敏感分支整段不比较')
  equal(encOnly.complete, false, '仅敏感分支锁定时不完整')

  /* ── D51：一条与两条敏感条目的锁定结果必须一样 ─────────── */
  await vault.unlock(password)
  const enc2 = repos.entries.create({ primaryBranchId: enc, title: '体检报告二', bodyMd: '复查结果 S24-ENC2-MARKER', roleIds: [role] })
  ctx.stamp(enc2.id, 9000)
  vault.lock()
  fake.reset()
  const twoLocked = await semanticSearch(searchOpts({ query: '体检' }))
  equal(twoLocked, noHitLocked, '锁定态一条与两条敏感条目的结果逐字段一致（D51）')
  equal(fake.documentTexts().length, 0, '两条敏感条目锁定时仍不嵌入文档')

  /* ── 解锁：敏感条目临时嵌入参与排序，但绝不落盘 ───────── */
  await vault.unlock(password)
  fake.reset()
  const unlocked = await semanticSearch(searchOpts({ vaultLocked: false, query: '体检' }))
  equal(hitIds(unlocked.hits), [legacy, enc2.id, enc1], '解锁后敏感条目临时嵌入参与排序（同分新到旧）')
  equal(unlocked.hits.map((hit) => hit.security), ['encrypted', 'encrypted', 'encrypted'], '敏感命中带各自 security')
  equal(unlocked.scanned, 10, '解锁 scanned = 可见 6 + 临时敏感 4')
  equal(unlocked.complete, true, '解锁且全部可读时 complete=true')
  equal(unlocked.message, '找到 3 条。', '解锁后命中提示')
  assert(fake.documentTexts().some((text) => text.includes('S24-ENC-MARKER')) && fake.documentTexts().some((text) => text.includes('S24-LEGACY-MARKER')), '敏感文本只在本次查询临时嵌入')
  equal(sortIds(rowIds()), sortIds(visibleIds), '解锁语义检索后 entry_embedding 仍无敏感行')
  assert(!hasSecret(ctx.rows()), '持久化索引中没有敏感标记')
  const strictHit = await semanticSearch(searchOpts({ vaultLocked: false, query: '秘密日记' }))
  equal(hitIds(strictHit.hits), [strict1], 'strict 条目解锁态可被语义命中')
  equal(strictHit.scanned, 10, 'strict 查询 scanned 同口径')
  equal(strictHit.complete, true, 'strict 命中 complete=true')
  equal(sortIds(rowIds()), sortIds(visibleIds), 'strict 临时嵌入后仍无敏感行')

  vault.lock()
  fake.reset()
  const relocked = await semanticSearch(searchOpts({ query: '体检' }))
  equal(relocked.hits, [], '再次锁定后敏感条目不再出现')
  equal(relocked.complete, false, '再次锁定 complete=false')
  equal(relocked.scanned, 6, '再次锁定 scanned 只计可见')
  equal(fake.documentTexts().length, 0, '再次锁定不嵌入任何文档')
  equal(sortIds(rowIds()), sortIds(visibleIds), '再次锁定后索引仍无敏感行')
}
