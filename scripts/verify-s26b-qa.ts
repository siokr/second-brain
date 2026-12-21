/** S26B 在隔离 SQLite 和演示保险库上验证真实的问答会话。 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Socket } from 'node:net'
import { openAppDatabase } from '../main/db'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import { createQaSession } from '../main/search/qa'
import { collectEvidence, readEvidence } from '../main/search/qa-evidence'
import type { QaSearchResult } from '../shared/qa'

let passed = 0
function check(condition: unknown, label: string): asserts condition {
  assert.ok(condition, 'CHECK_QA_' + label)
  passed++
}

async function verify(): Promise<void> {
  mkdirSync('tmp', { recursive: true })
  const dir = mkdtempSync(join('tmp', 's26b-qa-'))
  let vault: Vault | null = null
  const app = openAppDatabase(':memory:', { crypto: lazyEntryCrypto(() => vault) })
  const { db, repos } = app
  const { roles, branches, entries } = repos
  const originalFetch = globalThis.fetch
  const originalConnect = Socket.prototype.connect
  let attempted = 0
  const offline = (): never => { attempted++; throw new Error('CHECK_QA_OFFLINE') }
  globalThis.fetch = offline
  Socket.prototype.connect = offline
  try {
    vault = new Vault(new VaultStore(dir), db)
    await vault.initialize('演示库口令-S26B')
    const current = roles.create({ name: '工作' }).id
    const other = roles.create({ name: '生活' }).id
    const removed = roles.create({ name: '归档' }).id
    const root = branches.create({ roleId: current, name: '阅读器' }).id
    const child = branches.create({ roleId: current, parentId: root, name: '子分支', securityOverride: 'shared' }).id
    const outside = branches.create({ roleId: current, name: '选区外' }).id
    const encrypted = branches.create({ roleId: current, parentId: root, name: 'C_PATH', securityOverride: 'encrypted' }).id
    const foreign = branches.create({ roleId: other, name: 'D_PATH' }).id
    const note = (primaryBranchId: string, title: string, bodyMd: string, roleIds: string[] = []) =>
      entries.create({ primaryBranchId, title, bodyMd, roleIds }).id
    const a = note(root, 'A', '阅读器后端端口 8081')
    entries.create({ primaryBranchId: root, title: 'B 端口', bodyMd: '部署前备份', fields: { hint: '端口' } })
    const c = note(encrypted, 'C_TITLE', 'C_BODY 端口')
    check(entries.get(c)?.bodyMd === 'C_BODY 端口', 'UNLOCKED_FIXTURE')
    note(foreign, 'D_TITLE', 'D_BODY 端口')
    note(foreign, '错误归属', '端口', [current])
    note(outside, '未选', '端口')
    note(child, '多角色', '共享证据', [current, other])
    note(child, '失效角色', '失效关联 端口', [current, removed])
    roles.softDelete(removed)
    entries.softDelete(note(root, '已删除', '端口'))
    for (const security of ['encrypted', 'strict'] as const) {
      entries.create({ primaryBranchId: root, title: security, bodyMd: '端口', security })
    }

    let locked = false
    let epoch = 0
    let activeDb = db
    const deps = {
      getRepos: () => repos, getDb: () => activeDb,
      isVaultLocked: () => locked, lockEpoch: () => epoch
    }
    const qa = createQaSession(deps)
    const params = { query: '端口', branchIds: [root] }
    const search = (query = '端口', branchIds = [root], includeDescendants = false) => {
      const result = qa.search({ query, branchIds, includeDescendants })
      check(result.ok, 'SEARCH')
      return result
    }
    const empty = (r: QaSearchResult) => !r.ok || r.candidates.length === 0
    const source = () => {
      const r = search()
      check(r.candidates.length === 1 && r.candidates[0].title === 'A', 'SOURCE')
      return { requestId: r.requestId, ref: r.candidates[0].ref }
    }
    const changes = () => db.prepare('SELECT total_changes() AS n').get<{ n: number }>()!.n
    const before = changes()
    check(empty(qa.search(params)), 'NO_ROLE')
    qa.setRole(current)
    const direct = search('端口', [root], true)
    check(direct.candidates.length === 1 && direct.candidates[0].text === '阅读器后端端口 8081', 'VISIBLE_ONLY')
    check(!['C_PATH', 'C_TITLE', 'C_BODY', 'D_PATH', 'D_TITLE', 'D_BODY', a, current, root].some(
      token => JSON.stringify(direct).includes(token)), 'NO_METADATA')
    check(Object.keys(direct).sort().join(',') === 'candidates,ok,requestId', 'NO_COUNTS')
    check(empty(qa.search({ ...params, branchIds: [] })) && empty(qa.search({ ...params, query: '  ' })), 'EMPTY')
    check(empty(qa.search({ ...params, branchIds: [foreign] })), 'FOREIGN')
    check(empty(qa.search({ ...params, authorized: true, roleId: other } as typeof params)), 'FORGED')
    check(empty(search('共享证据')), 'NO_DESCENDANTS')
    check(search('共享证据', [root], true).candidates[0]?.title === '多角色', 'DESCENDANTS')
    check(search('共享证据', [root, child], true).candidates.length === 1, 'SHARED_ONCE')
    check(empty(search('失效关联', [child])), 'ROLE_REMOVED')
    check(empty(search('阅读器后端端口是什么？')), 'NO_SEMANTIC')
    check(empty(search('数据库端口')), 'NO_ANSWER')
    const first = source()
    const preview = qa.locate(first)
    check(preview.ok && preview.bodyMd.slice(preview.start, preview.end) === '阅读器后端端口 8081', 'LOCATE')
    check(changes() === before, 'READ_ONLY')

    const another = createQaSession(deps)
    another.setRole(current)
    another.search(params)
    check(!another.locate(first).ok, 'WINDOW')
    const second = source()
    check(!qa.locate(first).ok, 'REQUEST')
    check(!qa.locate({ ...second, ref: 'S999' }).ok, 'REF')
    check(!qa.locate({ ...source(), entryId: c } as typeof first).ok, 'FORGED_LOCATE')
    function invalidated(label: string, action: () => void): void {
      const old = source()
      action()
      check(!qa.locate(old).ok, label)
    }
    invalidated('CLEAR', () => qa.clear())
    invalidated('EMPTY_RESULT', () => { search('数据库端口') })
    invalidated('NEW_SCOPE', () => { search('端口', [outside]) })
    invalidated('ROLE_SWITCH', () => { qa.setRole(other); qa.setRole(current) })
    invalidated('LOCK', () => { locked = true })
    check(empty(qa.search(params)), 'LOCK_SEARCH')
    check(qa.branches().length === 0, 'BRANCH_LOCK')
    locked = false
    invalidated('RELOCK', () => { epoch++ })
    const otherApp = openAppDatabase(':memory:')
    try {
      invalidated('DATABASE', () => { activeDb = otherApp.db })
    } finally {
      activeDb = db
      otherApp.close()
    }
    const update = (sql: string) => db.prepare('UPDATE entry SET ' + sql + ' WHERE id=:id').run({ id: a })
    // 即使没有会话级写入检测，来源读取本身也必须核对权限、原文区间和修订。
    const scope = { roleId: current, roots: new Set([root]), includeDescendants: false }
    const evidence = () => collectEvidence(repos, scope, '端口')[0]
    const original = evidence()
    invalidated('SAME_TIMESTAMP', () => update("body_md = '阅读器后端端口 8082'"))
    check(readEvidence(repos, scope, original) === null, 'TEXT_CHANGED')
    const previous = evidence()
    update('updated_at=updated_at+1')
    check(readEvidence(repos, scope, previous) === null, 'REVISION')
    invalidated('REVERTED', () => { update("title='短暂修改'"); update("title='A'") })
    const permitted = evidence()
    invalidated('RECLASSIFY', () => update("security='strict'"))
    check(readEvidence(repos, scope, permitted) === null, 'RECHECK_PERMISSION')
    update("security='public'")
    invalidated('MOVE', () => { entries.update(a, { primaryBranchId: outside }) })
    entries.update(a, { primaryBranchId: root })
    invalidated('DELETE', () => entries.softDelete(a))

    // 直接构造损坏的历史树，模拟外层密级与子分支的缓存值不同、祖先缺失或成环。
    const parent = branches.create({ roleId: current, name: '祖先' }).id
    const leaf = branches.create({ roleId: current, name: '后代', parentId: parent }).id
    note(leaf, '后代', '祖先测试')
    const parentChange = (sql: string) => db.prepare('UPDATE branch SET ' + sql + ' WHERE id=:id').run({ id: parent })
    parentChange("security='encrypted'")
    check(empty(qa.search({ query: '祖先测试', branchIds: [leaf] })), 'ANCESTOR')
    const choices = qa.branches()
    check(choices.some(b => b.value === child && b.label === '工作 / 阅读器 / 子分支') &&
      !choices.some(b => [leaf, parent, foreign, encrypted].includes(b.value)), 'BRANCH_OPTIONS')
    parentChange("security='public', security_override='strict'")
    check(empty(qa.search({ query: '祖先测试', branchIds: [leaf] })), 'OVERRIDE')
    parentChange('security_override=NULL')
    parentChange("security='public', deleted_at=1")
    check(empty(qa.search({ query: '祖先测试', branchIds: [leaf] })), 'ORPHAN')
    db.prepare('UPDATE branch SET deleted_at=NULL, parent_id=:leaf WHERE id=:parent').run({ leaf, parent })
    check(empty(qa.search({ query: '祖先测试', branchIds: [leaf] })), 'CYCLE')
    parentChange('parent_id=NULL')

    const wide = branches.create({ roleId: current, name: '分页' }).id
    const late = note(wide, '第 1001 条', '唯一依据')
    // 存量敏感明文也命中。先只做密级过滤后还要继续翻页，第二轮加入普通无关行。
    const fill = db.prepare(`INSERT INTO entry(id, primary_branch_id, title, body_md, security, created_at, updated_at)
      VALUES (:id, :wide, '填充', :body, :security, :ts, :ts)`)
    db.transaction(() => {
      for (let i = 0; i < 1000; i++) {
        fill.run({ id: 's' + i, wide, body: '唯一依据', security: 'encrypted', ts: Date.now() + 1000 })
      }
    })
    check(entries.listByBranch(wide, { offset: 1000, limit: 1 })[0]?.id === late, 'PAGE_FIXTURE')
    const last = () => search('唯一依据', [wide]).candidates
    check(last().map(item => item.title).join() === '第 1001 条', 'HIDDEN_PAGE')
    db.prepare("UPDATE entry SET security='public', body_md='无关内容' WHERE primary_branch_id=:wide AND id<>:late")
      .run({ wide, late })
    check(last()[0]?.title === '第 1001 条', 'PAGE')
    for (let i = 0; i < 5; i++) note(root, '预算' + i, '预算命中')
    check(search('预算命中').candidates.length === 3, 'LIMIT')

    const hash = 'a'.repeat(64)
    const attachment = '![图像标志](attachment://' + hash + '){width=32%}'
    const passage = '开头\r\n\r\n🚀只读摘录' + attachment + '末尾请求\n\n只读摘录'
    note(root, '附件', passage)
    for (const [query, expected] of [['只读摘录', '🚀只读摘录'], ['末尾请求', '末尾请求']]) {
      const hit = search(query)
      const part = hit.candidates[0]
      check(hit.candidates.length === 1 && part.text === expected && !part.truncated, 'ATTACHMENT')
      const location = qa.locate({ requestId: hit.requestId, ref: part.ref })
      check(location.ok && location.start === passage.indexOf(expected) &&
        passage.slice(location.start, location.end) === expected, 'OFFSET')
    }
    check(empty(search('图像标志')) && empty(search(hash)), 'ATTACHMENT_SEARCH')
    note(root, '残缺标记', '裸附件 attachment://broken\n图片数据 data:image/png;base64,AAAA')
    check(empty(search('裸附件')) && empty(search('图片数据')), 'RAW_ATTACHMENT')
    note(root, '长文', '前'.repeat(700) + '命中位置' + '后'.repeat(700))
    const part = search('命中位置').candidates[0]
    check(part.truncated && part.text.includes('命中位置') && [...part.text].length <= 400, 'BUDGET')

    // S30B.1 仅消费本地正文流，不构建模型。检查实际候选，不能以「模型从未运行」代替权限证明。
    const group = branches.create({ roleId: current, name: '语义选区' }).id
    const sub = branches.create({ roleId: current, parentId: group, name: '普通子分支' }).id
    const sealed = branches.create({ roleId: current, parentId: group, name: '禁用', securityOverride: 'encrypted' }).id
    note(sealed, '禁用', '敏感分支')
    note(sub, '子标题', '普通子段', [current, other])
    note(sub, '失效角色', '不应嵌入', [current, removed])
    for (const security of ['encrypted', 'strict'] as const) {
      entries.create({ primaryBranchId: group, title: security, bodyMd: '敏感条目', security })
    }
    entries.softDelete(note(group, '删除', '删除内容'))
    const head = '文'.repeat(399) + '🚀'
    const body = '  开头  ' + attachment + '  末尾  \r\n\n' + head + '结尾\nattachment://broken\ndata:image/png;base64,AAAA'
    const saved = entries.create({ primaryBranchId: group, title: '不嵌标题', bodyMd: body, fields: { hint: '不嵌字段' } })
    const local = { query: '不需要字面匹配', branchIds: [group] }
    const open = () => qa.openCorpus(local)!
    const baseline = changes()
    const parts = [...open().passages]
    check(parts.map(p => p.text).join('|') === ['开头','末尾',head,'结尾'].join('|'), 'CORPUS_BODY')
    check(parts.every((p,i) => p.entryId === saved.id && p.branchId === group && p.updatedAt === saved.updatedAt &&
      p.truncated === (i >= 2) && body.slice(p.start,p.end) === p.text &&
      Object.keys(p).sort().join() === 'branchId,end,entryId,start,text,truncated,updatedAt'), 'CORPUS_POSITION')
    const expanded = qa.openCorpus({ ...local, branchIds: [group,sub,foreign], includeDescendants: true })!
    check([...expanded.passages].map(p => p.text).sort().join('|') ===
      [...parts.map(p => p.text),'普通子段'].sort().join('|'), 'CORPUS_SCOPE')
    const pages = qa.openCorpus({ ...local, branchIds: [wide] })!
    check([...pages.passages].length === 1001, 'CORPUS_PAGE')
    check(changes() === baseline, 'CORPUS_READ_ONLY')
    check(!qa.openCorpus({ ...local, branchIds: [] }), 'CORPUS_INVALID')
    locked = true
    check(!qa.openCorpus(local), 'CORPUS_LOCKED')
    locked = false
    const stopped = (invalidate: () => void, first = false) => {
      const stream = open()
      if (!first) stream.passages.next()
      invalidate()
      try { stream.passages.next(); return false } catch (err) {
        return err instanceof Error && ['问答检索已取消', '问答范围已失效', '检索期间数据已变化，请重新搜索。'].includes(err.message)
      }
    }
    check(stopped(() => { locked = true }, true), 'CORPUS_START')
    locked = false
    check(stopped(() => qa.setRole(current)), 'CORPUS_CANCEL')
    check(stopped(() => { epoch++ }), 'CORPUS_EPOCH')
    check(stopped(() => entries.softDelete(saved.id)), 'CORPUS_WRITE')
    check(attempted === 0, 'OFFLINE')
    check(!Object.keys(require.cache).some(file => /[\\/]main[\\/](ai[\\/]client|search[\\/]local-embedder)\.js$/.test(file)), 'MODEL')
    console.log('PASS S26B QA: ' + passed + ' checks, offline, no model')
  } finally {
    globalThis.fetch = originalFetch
    Socket.prototype.connect = originalConnect
    vault?.lock()
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
void verify()
