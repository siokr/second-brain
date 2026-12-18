/**
 * S24 本地语义检索数据层验收（D52 / D53 / D51）。
 * 纯 Node、只用临时目录库；嵌入器用确定性的 FakeEmbedder，不下载模型、不联网。
 *
 * 本文件负责：v5 表、造数据、纯函数/常量/失败映射、首次建索引；检索与增量阶段
 * 在 scripts/lib/s24-search-cases.ts / s24-index-cases.ts（单文件 20KB 上限）。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { LATEST_VERSION } from '../main/db/migrations'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import {
  contentHash,
  entryContentText,
  syncSemanticIndex,
  SEMANTIC_MAX_CHARS,
  SEMANTIC_MIN_SCORE
} from '../main/search/semantic'
import {
  createLocalEmbedder,
  embeddingInputs,
  SemanticModelError,
  SEMANTIC_DIM,
  SEMANTIC_MODEL_ID,
  SEMANTIC_QUERY_PREFIX
} from '../main/search/local-embedder'
import { semanticFailure, SEMANTIC_NOT_READY_CODE } from '../main/search/failure'
import { FakeEmbedder, S24_DIM } from './lib/s24-fake-embedder'
import { runSearchCases } from './lib/s24-search-cases'
import { runIndexCases } from './lib/s24-index-cases'
import {
  assert,
  close,
  counter,
  equal,
  sortIds,
  type EmbeddingRow,
  type S24Context,
  type S24Ids
} from './lib/s24-verify-kit'

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s24-'))
  const dbPath = join(dir, 'second-brain.db')
  const password = 'S24 测试主密码'
  let vault: Vault | null = null
  const app = openAppDatabase(dbPath, { crypto: lazyEntryCrypto(() => vault) })
  const { roles, branches, entries } = app.repos
  const repos = app.repos
  const db = app.db
  const fake = new FakeEmbedder()

  try {
    const vaultInstance = new Vault(new VaultStore(join(dir, 'vault')), db)
    vault = vaultInstance
    await vaultInstance.initialize(password)

    /* ── 1. 迁移 v5：只增表 ───────────────────────────── */
    equal(app.migration.to, LATEST_VERSION, '新库迁移到最新版本')
    assert(LATEST_VERSION >= 5, '迁移版本至少为 v5')
    equal(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'entry_embedding'").get<{ name: string }>()?.name,
      'entry_embedding',
      'v5 建出 entry_embedding 表'
    )
    equal(
      db.prepare('PRAGMA table_info(entry_embedding)').all<{ name: string }>().map((col) => col.name),
      ['entry_id', 'model', 'dim', 'content_hash', 'vector', 'updated_at'],
      'entry_embedding 列齐全'
    )
    equal(
      Number(db.prepare('SELECT COUNT(*) AS n FROM schema_version WHERE version = 5').get<{ n: number }>()?.n),
      1,
      'schema_version 记录了 v5'
    )

    /* ── 2. 造数据：公开 / 共享 / 加密 / strict / 软删 / 敏感明文遗留 ── */
    const role = roles.create({ name: '我自己' })
    const plain = branches.create({ roleId: role.id, name: '日常' })
    const plainChild = branches.create({ roleId: role.id, parentId: plain.id, name: '日常子分支' })
    const shared = branches.create({ roleId: role.id, name: '共享', securityOverride: 'shared' })
    const enc = branches.create({ roleId: role.id, name: '体检', securityOverride: 'encrypted' })
    const strict = branches.create({ roleId: role.id, name: '秘密', securityOverride: 'strict' })

    const p1 = entries.create({ primaryBranchId: plain.id, title: '今天抽卡运气很差', bodyMd: '十连歪了三次', roleIds: [role.id], fields: { game: '抽卡', mood: '低落' } })
    const p2 = entries.create({ primaryBranchId: plain.id, title: '周末去公园散步', bodyMd: '天气很好', roleIds: [role.id], fields: { weather: '晴' } })
    const pChild = entries.create({ primaryBranchId: plainChild.id, title: '公园里的猫', bodyMd: '晒太阳', roleIds: [role.id] })
    const s1 = entries.create({ primaryBranchId: shared.id, title: '做了一道番茄炒蛋当晚饭', bodyMd: '很好吃', roleIds: [role.id], fields: { dish: '番茄炒蛋' } })
    const p3 = entries.create({ primaryBranchId: plain.id, title: '旧闻一则', bodyMd: '很久以前的事情', roleIds: [role.id] })
    const later = entries.create({ primaryBranchId: plain.id, title: '未来的保密条目', bodyMd: '暂时公开', roleIds: [role.id] })
    const gone = entries.create({ primaryBranchId: plain.id, title: '待删除的旧记录', bodyMd: '很快会被删掉', roleIds: [role.id] })
    entries.softDelete(gone.id)
    const enc1 = entries.create({ primaryBranchId: enc.id, title: '体检报告', bodyMd: '血压与血脂 S24-ENC-MARKER', roleIds: [role.id], fields: { note: '仅测试敏感字段 S24-ENC-MARKER' } })
    const strict1 = entries.create({ primaryBranchId: strict.id, title: '秘密日记', bodyMd: '只写给自己看 S24-STRICT-MARKER', roleIds: [role.id] })
    /* 存量未迁移的敏感明文：security=encrypted 但内容是明文；锁定时仓储仍读得出来（locked=false），
     * 所以「语义层按 vaultLocked + security 自己挡住它」必须有独立断言。 */
    const legacyId = 's24-legacy-plaintext'
    db.prepare(
      `INSERT INTO entry (id, primary_branch_id, title, body_md, template_id, fields, security, created_at, updated_at)
       VALUES (:id, :branchId, :title, :bodyMd, NULL, '{}', 'encrypted', :ts, :ts)`
    ).run({ id: legacyId, branchId: plain.id, title: '体检旧明文', bodyMd: '尚未迁移的敏感明文 S24-LEGACY-MARKER', ts: 11000 })

    const stamp = (id: string, ts: number): void => {
      db.prepare('UPDATE entry SET created_at = :ts WHERE id = :id').run({ ts, id })
    }
    stamp(p1.id, 1000)
    stamp(p2.id, 2000)
    stamp(pChild.id, 3000)
    stamp(s1.id, 4000)
    stamp(p3.id, 5000)
    stamp(later.id, 6000)
    stamp(enc1.id, 8000)
    stamp(strict1.id, 10000)

    const markers = ['S24-ENC-MARKER', 'S24-ENC2-MARKER', 'S24-STRICT-MARKER', 'S24-LEGACY-MARKER']
    const rows = (): EmbeddingRow[] =>
      db.prepare('SELECT entry_id AS id, model, dim, content_hash AS hash, vector FROM entry_embedding ORDER BY entry_id').all()
    const rowIds = (): string[] => rows().map((row) => row.id)
    const hasSecret = (value: unknown): boolean => {
      const text = typeof value === 'string' ? value : JSON.stringify(value)
      return markers.some((marker) => text.includes(marker))
    }
    const ids: S24Ids = {
      role: role.id,
      plain: plain.id,
      plainChild: plainChild.id,
      shared: shared.id,
      enc: enc.id,
      strict: strict.id,
      p1: p1.id,
      p2: p2.id,
      pChild: pChild.id,
      s1: s1.id,
      p3: p3.id,
      later: later.id,
      gone: gone.id,
      enc1: enc1.id,
      strict1: strict1.id,
      legacy: legacyId
    }
    const ctx: S24Context = {
      repos,
      db,
      vault: vaultInstance,
      password,
      fake,
      ids,
      markers,
      stamp,
      rows,
      rowIds,
      hasSecret,
      searchOpts: (over) => ({ repos, db, embedder: fake, vaultLocked: true, ...over })
    }
    const asNumbers = (blob: Uint8Array): number[] => Array.from(new Float32Array(new Uint8Array(blob).buffer))

    /* ── 3. 纯函数：内容文本 / 哈希 / 嵌入器常量 / 失败映射 ── */
    const sample = entryContentText({ title: ' 标题 ', bodyMd: ' 正文 ', fields: { b: 7, a: '字段值', c: true, d: null } })
    assert(sample.includes('标题') && sample.includes('正文') && sample.includes('a: 字段值') && sample.includes('b: 7') && sample.includes('c: true'), '内容文本含标题/正文/字段值')
    assert(!sample.includes('d:'), 'null 字段不进内容文本')
    equal(entryContentText({ title: 'T', bodyMd: 'B', fields: { b: 2, a: 1 } }), entryContentText({ title: 'T', bodyMd: 'B', fields: { a: 1, b: 2 } }), '字段顺序不影响内容文本')
    const tail = 'TAIL-MARKER-不应出现'
    const longText = entryContentText({ title: '长标题'.repeat(100), bodyMd: '正'.repeat(3000) + tail, fields: { k: '值'.repeat(500) } })
    assert(longText.length <= SEMANTIC_MAX_CHARS, `内容文本截断到合计上限 ${SEMANTIC_MAX_CHARS} 字符内`)
    assert(!longText.includes(tail), '截断丢掉超长正文的尾部')
    const h1 = contentHash('abc')
    equal(h1.length, 64, 'sha256 哈希 64 位')
    equal(h1, contentHash('abc'), '哈希确定')
    assert(h1 !== contentHash('abd'), '内容不同哈希不同')
    equal(SEMANTIC_MIN_SCORE, 0.42, '默认最低相似度 0.42')
    assert(SEMANTIC_MODEL_ID === 'Xenova/bge-small-zh-v1.5' && SEMANTIC_DIM === 512, '模型与维度常量')
    equal(embeddingInputs(['问'], 'query'), [SEMANTIC_QUERY_PREFIX + '问'], '查询加 BGE 检索指令前缀')
    equal(embeddingInputs(['文'], 'document'), ['文'], '文档不加前缀')
    const lazy = createLocalEmbedder(join(dir, 'models-unused'))
    equal(lazy.model, SEMANTIC_MODEL_ID, '本地嵌入器 model')
    equal(lazy.dim, SEMANTIC_DIM, '本地嵌入器 dim')
    equal(await lazy.embed([], 'query'), [], '空文本不触发模型加载（可离线）')
    const failure = semanticFailure(new SemanticModelError('测试'))
    assert(failure !== null && failure.ok === false && failure.code === SEMANTIC_NOT_READY_CODE, '模型错误映射到未就绪失败分支')
    assert(failure.message.includes('语义索引尚未就绪'), '失败消息含「语义索引尚未就绪」')
    assert(failure.hint.includes('23MB') && failure.hint.includes('离线'), '失败提示含首次 23MB 与之后离线')
    assert(semanticFailure(new Error('其他错误')) === null, '非模型错误不映射为未就绪')

    /* ── 4. 首次建索引：只有 public/shared 且可读 ─────────── */
    const visibleIds = [p1.id, p2.id, pChild.id, s1.id, p3.id, later.id]
    fake.reset()
    const initial = await syncSemanticIndex(db, repos, fake)
    equal({ e: initial.embedded, r: initial.reused, x: initial.removed, t: initial.total }, { e: 6, r: 0, x: 0, t: 6 }, '首次同步嵌入 6 条 public/shared')
    equal(sortIds(rowIds()), sortIds(visibleIds), '索引行只有可见条目（无敏感/软删/敏感明文遗留）')
    equal(fake.documentTexts().length, 6, '首次同步嵌入 6 条文档')
    assert(!hasSecret(fake.documentTexts()), '首次同步不嵌入任何敏感文本')
    for (const row of rows()) {
      equal(row.model, fake.model, '行 model')
      equal(row.dim, S24_DIM, '行 dim')
      equal(row.vector.byteLength, S24_DIM * 4, '向量 blob 长度')
    }
    equal(rows().find((row) => row.id === p1.id)?.hash, contentHash(entryContentText(p1)), '行哈希 = sha256(内容文本)')
    close(asNumbers(rows().find((row) => row.id === p1.id)!.vector)[0]!, 1, 'p1 向量是假嵌入器输出')

    /* ── 5~11. 检索 / 增量 / 清理 / 重建（拆到 lib 里守 20KB）── */
    await runSearchCases(ctx)
    await runIndexCases(ctx)

    console.log(`\n✅ S24 本地语义检索验收通过：${counter.checks} 项断言`)
  } finally {
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('\n❌ S24 本地语义检索验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
