import { migrate } from '../../main/db/migrations'
/**
 * S24 验收 · 索引阶段：增量（新增 / 改标题 / 换模型 / 换维度 / 哈希不符）、
 * 清理（软删 / 变敏感）、重建恢复、关键词旧行为。
 */
import { search } from '../../main/search/index'
import {
  contentHash,
  entryContentText,
  rebuildSemanticIndex,
  semanticSearch,
  syncSemanticIndex
} from '../../main/search/semantic'
import { executeSearchRequest } from '../../main/search/request'
import { SemanticModelError, type SemanticEmbedder } from '../../main/search/local-embedder'
import { SEMANTIC_NOT_READY_CODE } from '../../main/search/failure'
import { FakeEmbedder, S24_DIM } from './s24-fake-embedder'
import { assert, equal, hitIds, sortIds, type S24Context } from './s24-verify-kit'

export async function runIndexCases(ctx: S24Context): Promise<void> {
  const { repos, db, vault, password, fake, ids, rows, rowIds, hasSecret, stamp, searchOpts } = ctx
  const { role, plain, p1, p2, pChild, s1, p3, later } = ids

  /* ── 增量：新增 / 改标题 / 换模型 / 换维度 / 哈希不符 ──── */
  await vault.unlock(password)
  fake.reset()
  const noop = await syncSemanticIndex(db, repos, fake)
  equal({ e: noop.embedded, r: noop.reused, x: noop.removed, t: noop.total }, { e: 0, r: 6, x: 0, t: 6 }, '未变条目全部复用，不重新嵌入')
  equal(fake.calls.length, 0, '无变化时完全不调用嵌入器')

  const pNew = repos.entries.create({ primaryBranchId: plain, title: '新加的一条', bodyMd: '还没有索引', roleIds: [role] })
  stamp(pNew.id, 7000)
  fake.reset()
  const added = await syncSemanticIndex(db, repos, fake)
  equal({ e: added.embedded, r: added.reused, x: added.removed, t: added.total }, { e: 1, r: 6, x: 0, t: 7 }, '新增条目只嵌入新增那条')
  equal(fake.documentTexts().length, 1, '新增时只嵌入 1 条文档')
  assert(fake.documentTexts()[0]!.includes('新加的一条'), '嵌入的是新增条目的内容')
  assert(rowIds().includes(pNew.id), '新增条目写入索引')

  const beforeP2 = rows().find((row) => row.id === p2)!
  const beforeP1 = rows().find((row) => row.id === p1)!
  const p2Updated = repos.entries.update(p2, { title: '周末外出散步' })
  fake.reset()
  const changed = await syncSemanticIndex(db, repos, fake)
  equal({ e: changed.embedded, r: changed.reused, x: changed.removed, t: changed.total }, { e: 1, r: 6, x: 0, t: 7 }, '只重嵌入标题变了的 1 条')
  equal(fake.documentTexts().length, 1, '只嵌入 1 条变更文档')
  assert(fake.documentTexts()[0]!.includes('周末外出散步') && !fake.documentTexts()[0]!.includes('公园'), '嵌入的是新内容')
  const afterChange = rows()
  const afterP2 = afterChange.find((row) => row.id === p2)!
  assert(Buffer.compare(Buffer.from(beforeP2.vector), Buffer.from(afterP2.vector)) !== 0, '变更条目的向量变了')
  equal(Buffer.compare(Buffer.from(beforeP1.vector), Buffer.from(afterChange.find((row) => row.id === p1)!.vector)), 0, '未变条目的向量逐字节不变')
  equal(afterP2.hash, contentHash(entryContentText(p2Updated)), '变更行 hash 更新')
  assert(afterP2.hash !== beforeP2.hash, '变更行 hash 变了')

  const fakeV2 = new FakeEmbedder({ model: 'fake-bge-small-zh-v2' })
  const modelChanged = await syncSemanticIndex(db, repos, fakeV2)
  equal({ e: modelChanged.embedded, r: modelChanged.reused, x: modelChanged.removed, t: modelChanged.total }, { e: 7, r: 0, x: 0, t: 7 }, '模型变化时旧行视为过期全部重算')
  assert(rows().every((row) => row.model === fakeV2.model), '所有行写入新模型名')
  const modelNoop = await syncSemanticIndex(db, repos, fakeV2)
  equal({ e: modelNoop.embedded, r: modelNoop.reused }, { e: 0, r: 7 }, '换模型后未变条目恢复复用')

  const fakeDim = new FakeEmbedder({ dim: 4 })
  const dimChanged = await syncSemanticIndex(db, repos, fakeDim)
  equal({ e: dimChanged.embedded, r: dimChanged.reused }, { e: 7, r: 0 }, '维度变化时全部重算')
  assert(rows().every((row) => row.dim === 4 && row.vector.byteLength === 16), '所有行写入新维度/向量长度')
  const dimNoop = await syncSemanticIndex(db, repos, fakeDim)
  equal({ e: dimNoop.embedded, r: dimNoop.reused }, { e: 0, r: 7 }, '换维度后未变条目恢复复用')
  const restored = await syncSemanticIndex(db, repos, fake)
  equal({ e: restored.embedded, r: restored.reused, t: restored.total }, { e: 7, r: 0, t: 7 }, '恢复模型/维度后全部重算')
  assert(rows().every((row) => row.model === fake.model && row.dim === S24_DIM && row.vector.byteLength === 32), '恢复后行列信息正确')

  db.prepare("UPDATE entry_embedding SET content_hash = 'tampered' WHERE entry_id = :id").run({ id: p1 })
  fake.reset()
  const tampered = await syncSemanticIndex(db, repos, fake)
  equal({ e: tampered.embedded, r: tampered.reused, x: tampered.removed }, { e: 1, r: 6, x: 0 }, '哈希不符只重算该条')
  equal(fake.documentTexts().length, 1, '只需嵌入被篡改哈希的一条')
  assert(rows().find((row) => row.id === p1)!.hash === contentHash(entryContentText(repos.entries.get(p1)!)), '被篡改的哈希被修回')

  /* ── 清理：软删 / 变敏感 → 删掉持久化行，不重嵌入 ─────── */
  repos.entries.softDelete(p3)
  assert(!rowIds().includes(p3), '软删提交即清理，不等下一次检索')
  // 模拟外部遗留的旧索引，独立验证同步兜底。
  db.prepare(`INSERT INTO entry_embedding SELECT :id, model, dim, content_hash, vector, updated_at
    FROM entry_embedding WHERE entry_id = :source`).run({ id: p3, source: p1 })
  fake.reset()
  const deleted = await syncSemanticIndex(db, repos, fake)
  equal({ e: deleted.embedded, r: deleted.reused, x: deleted.removed, t: deleted.total }, { e: 0, r: 6, x: 1, t: 6 }, '软删条目只清理行、不重嵌入')
  equal(fake.calls.length, 0, '软删清理不调用嵌入器')
  assert(!rowIds().includes(p3), '软删条目的持久化行被移除')

  const upgraded = repos.entries.update(later, { security: 'encrypted' })
  assert(!rowIds().includes(later), '升级敏感提交即清理，不依赖模型可用')
  equal(upgraded.security, 'encrypted', '公开条目升级为加密成功')
  fake.reset()
  const hidden = await syncSemanticIndex(db, repos, fake)
  equal({ e: hidden.embedded, r: hidden.reused, x: hidden.removed, t: hidden.total }, { e: 0, r: 5, x: 0, t: 5 }, '变敏感后持久化行被移除')
  equal(fake.calls.length, 0, '变敏感清理不调用嵌入器')
  const indexNow = [p1, p2, pChild, s1, pNew.id]
  equal(sortIds(rowIds()), sortIds(indexNow), '索引只剩仍为 public/shared 的条目')
  assert(!rowIds().includes(later), '变敏感的条目行已移除')

  /* ── 重建：缺行 / 坏哈希 / 被清零的向量都恢复 ─────────── */
  const originalPChild = rows().find((row) => row.id === pChild)!
  const originalHashS1 = contentHash(entryContentText(repos.entries.get(s1)!))
  db.prepare('DELETE FROM entry_embedding WHERE entry_id = :id').run({ id: p1 })
  db.prepare("UPDATE entry_embedding SET content_hash = 'broken' WHERE entry_id = :id").run({ id: s1 })
  db.prepare('UPDATE entry_embedding SET vector = zeroblob(:n) WHERE entry_id = :id').run({ n: S24_DIM * 4, id: pChild })
  fake.reset()
  const rebuilt = await rebuildSemanticIndex(db, repos, fake)
  equal({ e: rebuilt.embedded, r: rebuilt.reused, x: rebuilt.removed, t: rebuilt.total }, { e: 5, r: 0, x: 0, t: 5 }, '重建清空后全量嵌入 5 条')
  equal(sortIds(rowIds()), sortIds(indexNow), '重建后索引完整恢复')
  const rebuiltRows = rows()
  const afterPChild = rebuiltRows.find((row) => row.id === pChild)!
  equal(Buffer.compare(Buffer.from(originalPChild.vector), Buffer.from(afterPChild.vector)), 0, '重建后向量与原始一致')
  assert(Buffer.compare(Buffer.from(afterPChild.vector), Buffer.alloc(S24_DIM * 4)) !== 0, '重建不是保留被清零的向量')
  equal(rebuiltRows.find((row) => row.id === s1)!.hash, originalHashS1, '重建后哈希正确')
  assert(rebuiltRows.find((row) => row.id === p1)!.hash === contentHash(entryContentText(repos.entries.get(p1)!)), '被删的行已补回')
  equal(fake.documentTexts().length, 5, '重建嵌入 5 条可见文档')
  assert(!hasSecret(fake.documentTexts()), '重建期间不嵌入敏感文本')
  const afterRebuildNoop = await syncSemanticIndex(db, repos, fake)
  equal({ e: afterRebuildNoop.embedded, r: afterRebuildNoop.reused, x: afterRebuildNoop.removed, t: afterRebuildNoop.total }, { e: 0, r: 5, x: 0, t: 5 }, '重建后再同步全部复用')

  fake.reset()
  const finalSearch = await semanticSearch(searchOpts({ vaultLocked: false, query: '抽卡' }))
  equal(hitIds(finalSearch.hits), [p1, pChild, s1], '重建后语义检索仍正确（p2 已改标题不再相近）')
  equal(finalSearch.scanned, 10, '解锁检索 scanned = 可见 5 + 临时敏感 5')
  equal(finalSearch.complete, true, '解锁后内容可读 → complete=true')
  equal(sortIds(rowIds()), sortIds(indexNow), '检索结束后索引仍无敏感行')

  /* ── 关键词旧行为不变（缺省 keyword）＋ match 字段 ─────── */
  const kw = search({ repos, vaultLocked: false, query: '拉面' })
  equal(kw.hits.length, 0, '关键词旧行为：找不到拉面')
  const kwHit = search({ repos, vaultLocked: false, query: '抽卡' })
  assert(kwHit.hits.length > 0 && kwHit.hits.every((hit) => hit.match === 'keyword' && hit.score === undefined), '关键词命中带 match=keyword 且没有 score')
  assert(kwHit.hits.some((hit) => hit.matchedIn.includes('title')), '关键词命中仍带 matchedIn 位置')

  /* ── IPC 核心分发（executeSearchRequest，不依赖 electron）────── */
  const deps = {
    getRepos: () => repos,
    isVaultLocked: () => !vault.unlocked,
    lockEpoch: () => vault.lockEpoch,
    getDb: () => db,
    getEmbedder: () => fake
  }
  const viaIpc = await executeSearchRequest(deps, { query: '抽卡', mode: 'semantic' })
  assert(viaIpc.ok, '语义模式通过分发返回 ok')
  if (viaIpc.ok) {
    equal(hitIds(viaIpc.hits), [p1, pChild, s1], 'IPC 语义分支命中与数据层一致')
    assert(viaIpc.hits.every((hit) => hit.match === 'semantic' && typeof hit.score === 'number'), 'IPC 语义命中带 match/score')
  }
  const viaDefault = await executeSearchRequest(deps, { query: '抽卡' })
  assert(viaDefault.ok && viaDefault.hits.length > 0, '缺省 mode 走关键词并命中')
  if (viaDefault.ok) assert(viaDefault.hits.every((hit) => hit.match === 'keyword' && hit.score === undefined), '缺省 mode 命中为 keyword')
  const viaFilter = await executeSearchRequest(deps, { query: '', fieldFilters: [{ key: 'game', op: 'eq', value: '抽卡' }] })
  assert(viaFilter.ok && hitIds(viaFilter.hits).length === 1 && hitIds(viaFilter.hits)[0] === p1, '关键词模式字段筛选仍生效')
  const semanticIgnoresFilters = await executeSearchRequest(deps, { query: '抽卡', mode: 'semantic', fieldFilters: [{ key: 'game', op: 'eq', value: '不存在' }] })
  assert(semanticIgnoresFilters.ok && hitIds(semanticIgnoresFilters.hits).length === 3, '语义模式忽略字段筛选')
  const brokenModel: SemanticEmbedder = {
    model: 'broken',
    dim: 8,
    async embed() {
      throw new SemanticModelError('模拟加载失败')
    }
  }
  const notReady = await executeSearchRequest({ ...deps, getEmbedder: () => brokenModel }, { query: '抽卡', mode: 'semantic' })
  assert(!notReady.ok && notReady.code === SEMANTIC_NOT_READY_CODE, '模型不可用 → 语义索引尚未就绪失败分支')
  if (!notReady.ok) {
    assert(notReady.message.includes('语义索引尚未就绪') && notReady.hint.includes('23MB') && notReady.hint.includes('离线'), 'IPC 未就绪提示含下载/离线说明')
    equal(Object.keys(notReady).sort(), ['code', 'hint', 'message', 'ok'], 'IPC 失败形状是 VaultFailure 四字段')
  }
  const brokenOther: SemanticEmbedder = {
    model: 'broken',
    dim: 8,
    async embed() {
      throw new Error('模拟内部错误')
    }
  }
  const internal = await executeSearchRequest({ ...deps, getEmbedder: () => brokenOther }, { query: '抽卡', mode: 'semantic' })
  assert(!internal.ok && internal.code === 'INTERNAL' && internal.message.includes('模拟内部错误'), '其他错误走 INTERNAL 分支')
  const noDb = await executeSearchRequest({ ...deps, getDb: () => null }, { query: '抽卡', mode: 'semantic' })
  assert(!noDb.ok && noDb.code === 'INTERNAL', '数据库未就绪返回失败分支')
  const noRepos = await executeSearchRequest({ ...deps, getRepos: () => null }, { query: '抽卡' })
  assert(!noRepos.ok && noRepos.code === 'INTERNAL', '仓储未就绪返回失败分支')

  /* ── 分页：超过仓储默认 limit=200 / 单页 500 的条目不能被静默截断 ── */
  const many = repos.branches.create({ roleId: role, name: '分页测试' })
  const created: string[] = []
  for (let i = 0; i < 520; i += 1) {
    const entry = repos.entries.create({ primaryBranchId: many.id, title: `分页条目 ${String(i).padStart(3, '0')}`, bodyMd: '分页测试正文', roleIds: [role] })
    created.push(entry.id)
  }
  fake.reset()
  const paged = await syncSemanticIndex(db, repos, fake)
  equal({ e: paged.embedded, r: paged.reused, t: paged.total }, { e: 520, r: 5, t: 525 }, '分页遍历：520 条新条目全部入索引（超默认 200、跨 500 一页）')
  equal(fake.documentTexts().length, 520, '520 条新文档全部送去嵌入')
  const pagedIds = rowIds()
  assert(pagedIds.includes(created[0]!) && pagedIds.includes(created[519]!), '分页条目的首尾都在索引里')
  fake.reset()
  const pagedSearch = await semanticSearch(searchOpts({ vaultLocked: false, query: '抽卡' }))
  equal(hitIds(pagedSearch.hits), [p1, pChild, s1], '分页后检索仍按相似度返回原命中')
  equal(pagedSearch.scanned, 530, '分页后 scanned = 可见 525 + 临时敏感 5（520 条低分也实际比较）')
  equal(pagedSearch.complete, true, '分页后解锁检索仍完整')

  const payload = { mode: 'semantic' as const, query: '体检' }
  const duringQuery = (change: () => Promise<void> | void): SemanticEmbedder => ({
    model: fake.model, dim: fake.dim,
    async embed(texts, kind) {
      if (kind === 'query') await change()
      return fake.embed(texts, kind)
    }
  })
  const relock = duringQuery(async () => { vault.lock(); await vault.unlock(password) })
  const expired = await executeSearchRequest({ ...deps, getEmbedder: () => relock }, payload)
  assert(!expired.ok && !('hits' in expired), '锁定再解锁也不能返回前一次会话的敏感结果')
  const editing = duringQuery(() => { repos.entries.softDelete(p1) })
  const changedResult = await executeSearchRequest({ ...deps, getEmbedder: () => editing }, payload)
  assert(!changedResult.ok && !('scanned' in changedResult), '推理期间删除条目使整份结果失效')
  db.prepare("UPDATE branch SET security = 'strict' WHERE id = :id").run({ id: many.id })
  assert(!rowIds().includes(created[0]!), '公开条目所在分支变敏感即清掉向量')
  const fresh = repos.entries.create({ primaryBranchId: plain, title: '并发新增', roleIds: [role] })
  const changing: SemanticEmbedder = {
    model: fake.model, dim: fake.dim,
    async embed(texts, kind) {
      repos.entries.update(fresh.id, { title: '并发修改' })
      return fake.embed(texts, kind)
    }
  }
  await executeSearchRequest({ ...deps, getEmbedder: () => changing }, payload)
  assert(!rowIds().includes(fresh.id), '嵌入途中编辑不得落旧向量')
  vault.lock()
  fake.reset()
  await Promise.all([executeSearchRequest(deps, payload), executeSearchRequest(deps, payload)])
  equal(fake.documentTexts().length, 1, '两次并发搜索只同步一遍新增文档')

  // 退回真实 v5 表结构，构造已变敏感却还没再次检索的旧行。
  db.exec(`DROP TRIGGER embedding_entry; DROP TRIGGER embedding_branch; DROP TRIGGER embedding_role;
    DELETE FROM schema_version WHERE version = 6;`)
  db.prepare("UPDATE entry SET security = 'strict' WHERE id = :id").run({ id: fresh.id })
  migrate(db)
  assert(!rowIds().includes(fresh.id) && rowIds().includes(p2), 'v5 升级仅清除失效向量')
  db.prepare('UPDATE role SET deleted_at = 1 WHERE id = :role').run({ role })
  assert(!rowIds().includes(p2), '角色软删即清掉子分支向量')
}
