/**
 * S11 验收：关键词检索（用户 2026-11-06 定：加密分支解锁后在内存里搜）。
 *
 * D31 已记录的已知后果：加密分支的 title/body/fields 在库里是密文，
 * `LIKE '%q%'` 永远 0 命中。所以检索必须是两条路径。
 *
 * 判据：
 *   ① 明文分支能搜到（标题 / 正文 / 字段值）
 *   ② 解锁时加密分支也能搜到，且结果与明文分支**语义一致**
 *   ③ 锁定时加密分支不返回内容，但必须报告"N 个分支未搜索"
 *   ④ 不能出现"看起来完整但实际残缺"的结果
 *   ⑤ 字段筛选：数值比较、布尔匹配、字符串包含
 *   ⑥ 大小写不敏感（两条路径必须用同一个判定）
 *   ⑦ 结果按时间倒序、有 snippet 说明命中原因
 *   ⑧ 空查询 + 无筛选 → 明确提示，不是返回全库
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import { search, matchesEntry, satisfies, buildSnippet, type FieldFilter } from '../main/search/index'

let checks = 0

function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s11-'))
  const dbPath = join(dir, 'second-brain.db')

  let vault: Vault | null = null
  const app = openAppDatabase(dbPath, { crypto: lazyEntryCrypto(() => vault) })
  const { roles, branches, entries } = app.repos

  const role = roles.create({ name: '我自己' })
  const plain = branches.create({ roleId: role.id, name: '日常' })
  const secret = branches.create({
    roleId: role.id,
    name: '体检',
    securityOverride: 'encrypted'
  })

  vault = new Vault(new VaultStore(join(dir, 'vault')), app.db)
  await vault.initialize('检索测试主密码')

  /* ── 造数据：两个分支里放**同样语义**的条目 ──────────
   * 这样可以直接对比"两条路径的结果是否一致"。 */
  const plainEntry = entries.create({
    primaryBranchId: plain.id,
    title: '今天吃了拉面',
    bodyMd: '汤头很浓，面条筋道',
    roleIds: [role.id],
    fields: { rating: 5, spicy: false, note: '下次加面' }
  })
  const secretEntry = entries.create({
    primaryBranchId: secret.id,
    title: '体检报告 2026-11',
    bodyMd: '血压 118/76，血脂偏高',
    roleIds: [role.id],
    fields: { ldl: 3.8, flagged: true, note: '三个月后复查' }
  })

  /* 另一条用来测"不该命中"（关键词无关） */
  entries.create({
    primaryBranchId: plain.id,
    title: '周末爬山',
    bodyMd: '天气很好',
    roleIds: [role.id],
    fields: { rating: 4 }
  })

  /* ── 1.	① 明文分支：标题 / 正文 / 字段都能搜到 ────────── */
  {
    const byTitle = search({ repos: app.repos, vaultLocked: false, query: '拉面' })
    equal(byTitle.hits.length, 1, '① 按标题搜到 1 条')
    equal(byTitle.hits[0]!.entryId, plainEntry.id, '① 搜到的是正确那条')
    assert(byTitle.hits[0]!.matchedIn.includes('title'), '① matchedIn 标明命中的是 title')

    const byBody = search({ repos: app.repos, vaultLocked: false, query: '汤头' })
    equal(byBody.hits.length, 1, '① 按正文搜到 1 条')
    assert(byBody.hits[0]!.matchedIn.includes('body'), '① matchedIn 标明命中的是 body')
    assert(byBody.hits[0]!.snippet.includes('汤头'), `① snippet 要含关键词：${byBody.hits[0]!.snippet}`)

    const byField = search({ repos: app.repos, vaultLocked: false, query: '下次加面' })
    equal(byField.hits.length, 1, '① 按字段值搜到 1 条')
    assert(
      byField.hits[0]!.matchedIn.some((m) => m.startsWith('fields.')),
      `① matchedIn 标明命中的是某个字段：${JSON.stringify(byField.hits[0]!.matchedIn)}`
    )
  }

  /* ── 2.	⑥ 大小写不敏感（两条路径同一条判定）──────────── */
  {
    const lower = search({ repos: app.repos, vaultLocked: false, query: 'ramen' })
    equal(lower.hits.length, 0, '⑥ 库里没有 ramen，命中 0')

    // 用英文内容测大小写
    entries.create({
      primaryBranchId: plain.id,
      title: 'Ramen Notes',
      bodyMd: 'Broth is rich',
      roleIds: [role.id]
    })
    const hitUpper = search({ repos: app.repos, vaultLocked: false, query: 'RAMEN' })
    equal(hitUpper.hits.length, 1, '⑥ 大写关键词能搜到（大小写不敏感）')
    const hitLower = search({ repos: app.repos, vaultLocked: false, query: 'ramen' })
    equal(hitLower.hits.length, 1, '⑥ 小写关键词也能搜到')
    equal(hitUpper.hits[0]!.entryId, hitLower.hits[0]!.entryId, '⑥ 两种大小写搜到同一条')
  }

  /* ── 3.	② 解锁时加密分支也能搜到 ─────────────────────── */
  {
    assert(!vault!.unlocked === false, '（此时保险库已解锁）')

    const hit = search({ repos: app.repos, vaultLocked: false, query: '体检' })
    equal(hit.hits.length, 1, '② 解锁时能搜到加密分支的条目')
    equal(hit.hits[0]!.entryId, secretEntry.id, '② 搜到的是加密分支那条')
    equal(hit.hits[0]!.title, '体检报告 2026-11', '② 返回的是明文标题（不是密文）')
    assert(!hit.hits[0]!.title.includes('sbenc:v1:'), '② 结果里不得出现密文前缀')

    /* 同一个关键词在正文里也能命中 */
    const byBody = search({ repos: app.repos, vaultLocked: false, query: '血脂' })
    equal(byBody.hits.length, 1, '② 加密分支的正文也能搜到')
    assert(byBody.hits[0]!.matchedIn.includes('body'), '② matchedIn 是 body')
    assert(byBody.hits[0]!.snippet.includes('血脂'), '② snippet 含关键词')

    // 字段值也能搜
    const byField = search({ repos: app.repos, vaultLocked: false, query: '复查' })
    equal(byField.hits.length, 1, '② 加密分支的字段值也能搜到')
  }

  /* ── 4.	③ 锁定时：不返回内容，但必须报告缺口 ──────────── */
  {
    vault!.lock()

    const locked = search({ repos: app.repos, vaultLocked: true, query: '体检' })
    equal(locked.hits.length, 0, '③ 锁定时加密分支的内容搜不到')

    /* ③ 头号断言：必须报告「有不完整内容」，但**不许报数量**（D51） */
    equal(locked.complete, false, '③ 结果标记为不完整')
    assert(/锁定/.test(locked.message), `③ 消息要说清原因可能是锁定：${locked.message}`)
    assert(/解锁/.test(locked.message), `③ 要告诉用户下一步怎么做：${locked.message}`)
    /* ③b 结果对象里根本不该有计数字段；提示里除命中数之外不许再有数字 */
    assert(!('skippedBranches' in locked), '③b 结果里不再有 skippedBranches')
    assert(!('skippedEntries' in locked), '③b 结果里不再有 skippedEntries')
    assert(
      !/\d/.test(locked.message.replace(/^找到 \d+ 条/, '')),
      `③b 缺口提示里除命中数外不许出现数字：${locked.message}`
    )
    /* ④b 「搜索了 N 条」必须只算真搜过的。锁定分支整段没搜，
     * 它的条数一旦混进来，这个数就成了加密分支规模的探针。 */
    equal(locked.scanned, 3, '④b 锁定分支的条目不许计入「搜索了 N 条」')

    // 明文分支照常能搜
    const plainHit = search({ repos: app.repos, vaultLocked: true, query: '拉面' })
    equal(plainHit.hits.length, 1, '③ 锁定时明文分支仍然能搜')
    equal(plainHit.complete, false, '③ 但整体仍标记不完整（因为加密分支没搜）')
  }

  /* ── 5.	④ 不能"看起来完整但实际残缺"────────────────── */
  {
    // 搜索一个只存在于加密分支的词
    const onlySecret = search({ repos: app.repos, vaultLocked: true, query: '血脂' })
    equal(onlySecret.hits.length, 0, '④ 锁定时搜不到加密内容')

    /* ④ 关键：0 命中时**必须**说明"不完整"，
     * 否则用户会以为库里真的没有这个内容。 */
    equal(onlySecret.complete, false, '④ 0 命中时也必须标记不完整')
    assert(
      /锁定/.test(onlySecret.message),
      `④ 0 命中时必须说明可能是锁定导致的：${onlySecret.message}`
    )
    /* ④b 「0 命中 + 有缺口」与「0 命中 + 无缺口」的提示必须能区分，
     * 但两条缺口提示之间不能透露规模。 */
    assert(
      !/\d/.test(onlySecret.message.replace(/^找到 \d+ 条/, '')),
      `④b 0 命中时缺口提示除命中数外也不许有数字：${onlySecret.message}`
    )
  }

  /* ── 6.	⑤ 字段筛选 ─────────────────────────────────── */
  {
    await vault!.unlock('检索测试主密码')

    const gt: FieldFilter = { key: 'rating', op: 'gt', value: 4 }
    const hit1 = search({ repos: app.repos, vaultLocked: false, query: '', fieldFilters: [gt] })
    equal(hit1.hits.length, 1, '⑤ rating > 4 命中 1 条（拉面那条 rating=5）')
    equal(hit1.hits[0]!.entryId, plainEntry.id, '⑤ 命中正确那条')

    const gte: FieldFilter = { key: 'rating', op: 'gte', value: 4 }
    const hit2 = search({ repos: app.repos, vaultLocked: false, query: '', fieldFilters: [gte] })
    assert(hit2.hits.length >= 2, `⑤ rating >= 4 命中至少 2 条：实际 ${hit2.hits.length}`)

    // 布尔
    const boolFilter: FieldFilter = { key: 'spicy', op: 'eq', value: false }
    const hit3 = search({ repos: app.repos, vaultLocked: false, query: '', fieldFilters: [boolFilter] })
    assert(hit3.hits.length >= 1, '⑤ 布尔筛选能命中')

    // 组合：关键词 AND 字段筛选
    const combined = search({
      repos: app.repos,
      vaultLocked: false,
      query: '拉面',
      fieldFilters: [gt]
    })
    equal(combined.hits.length, 1, '⑤ 关键词 + 字段筛选是 AND 关系')

    // 不满足筛选的不返回
    const noMatch = search({
      repos: app.repos,
      vaultLocked: false,
      query: '拉面',
      fieldFilters: [{ key: 'rating', op: 'lt', value: 3 }]
    })
    equal(noMatch.hits.length, 0, '⑤ 字段不满足时即使关键词命中也不返回')
  }

  /* ── 7.	字段筛选的边界 ──────────────────────────────── */
  {
    assert(satisfies(50, { key: 'x', op: 'gt', value: 40 }), '数值 gt 正常')
    assert(!satisfies(50, { key: 'x', op: 'gt', value: 60 }), '数值 gt 不满足时 false')
    assert(!satisfies('50', { key: 'x', op: 'gt', value: 40 }), '字符串 "50" 不做数值比较（否则会误匹配文本字段）')
    assert(!satisfies(undefined, { key: 'x', op: 'eq', value: 'a' }), '字段不存在时 false')
    assert(!satisfies(null, { key: 'x', op: 'eq', value: 'a' }), '字段为 null 时 false')

    // eq 跨类型：用户输入都是字符串
    assert(satisfies(true, { key: 'x', op: 'eq', value: 'true' }), 'eq 允许 "true" 匹配 boolean true')
    assert(satisfies(50, { key: 'x', op: 'eq', value: '50' }), 'eq 允许 "50" 匹配 number 50')

    // contains
    assert(satisfies('下次加面', { key: 'x', op: 'contains', value: '加面' }), 'contains 正常')
    assert(!satisfies('别的', { key: 'x', op: 'contains', value: '加面' }), 'contains 不满足时 false')
  }

  /* ── 8.	⑦ 排序与 snippet ────────────────────────────── */
  {
    /* 为了让"按时间倒序"这条断言**真的能变红**，必须有一条
     * 来自**另一个分支**、且时间很早的记录：
     * `listByBranch` 内部已按 created_at DESC 排序，所以同分支内的数据天然有序；
     * 只有跨分支合并时，不排序才会暴露（真实踩到的假断言）。
     * 另建一个分支，把它的条目时间改到最早。 */
    // 用 '0000' 开头让它在角色内的排序里排最前（分支按 sort/created_at 升序遍历），
    // 这样不排序时它会被**先**收集到，从而暴露顺序问题
    const earlyBranch = branches.create({ roleId: role.id, name: '很早的', sort: -1 })
    const old = entries.create({
      primaryBranchId: earlyBranch.id,
      title: 'a 很早的一条',
      bodyMd: 'a',
      roleIds: [role.id]
    })
    app.db
      .prepare('UPDATE entry SET created_at = :ts WHERE id = :id')
      .run({ ts: 1_000_000, id: old.id })

    const all = search({ repos: app.repos, vaultLocked: false, query: 'a' })
    assert(all.hits.length > 0, '⑦ 搜 "a" 有结果')
    assert(all.hits.length >= 2, '⑦ 至少两条结果才能验证排序')
    for (let i = 1; i < all.hits.length; i += 1) {
      assert(all.hits[i - 1]!.createdAt >= all.hits[i]!.createdAt, '⑦ 结果按创建时间倒序')
    }
    // 最早那条必须排在最后（跨分支合并后仍要正确）
    equal(all.hits[all.hits.length - 1]!.entryId, old.id, '⑦ 跨分支合并后最早创建的那条仍排最后')

    equal(buildSnippet('', 'x'), '', '⑦ 空正文 → 空片段')
    const long = 'A'.repeat(100)
    const snippet = buildSnippet(long, 'A', 10)
    assert(snippet.length < long.length, '⑦ 长正文的片段被截断')
    assert(snippet.includes('…') || snippet.length <= 40, '⑦ 截断时有省略号或足够短')

    const middle = `前面很长一段${'x'.repeat(50)}关键词${'y'.repeat(50)}后面`
    const s2 = buildSnippet(middle, '关键词', 10)
    assert(s2.includes('关键词'), '⑦ 片段里含关键词')
    assert(s2.startsWith('…'), '⑦ 关键词在中间时前面有省略号')
  }

  /* ── 9.	⑧ 空查询 + 无筛选 → 明确提示 ─────────────────── */
  {
    const empty = search({ repos: app.repos, vaultLocked: false, query: '', fieldFilters: [] })
    equal(empty.hits.length, 0, '⑧ 空查询不返回全库')
    assert(/请输入关键词|字段筛选/.test(empty.message), `⑧ 要提示用户怎么做：${empty.message}`)
  }

  /* ── 10.	分支范围限制 ─────────────────────────────────── */
  {
    const inBranch = search({
      repos: app.repos,
      vaultLocked: false,
      query: '拉面',
      branchIds: [plain.id]
    })
    equal(inBranch.hits.length, 1, '分支限定生效')

    const notInBranch = search({
      repos: app.repos,
      vaultLocked: false,
      query: '体检',
      branchIds: [plain.id]
    })
    equal(notInBranch.hits.length, 0, '分支限定排除了别的分支')
  }

  /* ── 11.	matchesEntry 的纯函数行为（不依赖库）─────────── */
  {
    const entry = { title: '标题含词', bodyMd: '正文含词', fields: { k: '字段含词' } }
    equal(matchesEntry(entry, '词', []).sort(), ['body', 'fields.k', 'title'], '三个位置都能命中')
    equal(matchesEntry(entry, '不存在', []), [], '不命中返回空数组')
    equal(matchesEntry(entry, '', []), [], '空关键词 + 无筛选 → 空（调用方据此拒绝执行搜索）')

    /* 空关键词 + 有筛选：**必须返回非空**，否则「只有筛选、没有关键词」
     * 的搜索会永远 0 命中（真实踩到的逻辑缺陷） */
    equal(
      matchesEntry(entry, '', [{ key: 'k', op: 'contains', value: '含词' }]),
      ['filter'],
      '空关键词 + 满足的筛选 → 返回 filter 标记（表示"命中但非关键词命中"）'
    )
    equal(
      matchesEntry(entry, '', [{ key: 'k', op: 'contains', value: '不含' }]),
      [],
      '空关键词 + 不满足的筛选 → 空数组'
    )

    // 字段筛选不满足时，即使关键词命中也不返回
    equal(
      matchesEntry(entry, '词', [{ key: 'k', op: 'gt', value: 10 }]),
      [],
      '字段筛选不满足时不命中'
    )
  }

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S11 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S11 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
