import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/* S24 本地语义检索的变异证明：
 * 把「阈值失效」「排序反向」「内容哈希不比对/恒不匹配」「换模型/换维度不重算」
 * 「软删不清理行」「变敏感仍落盘」「锁定时仍嵌入敏感条目」「重建不清空」
 * 「关键词命中不再标 keyword」等旧 bug 分别放回去，verify-s24-semantic 必须都变红；
 * 恢复后必须绿。每条变异前断言 anchor 在源文件里恰好出现一次。 */
const root = fileURLToPath(new URL('..', import.meta.url))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, timeout) =>
  spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function compile(label) {
  const tsc = run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000)
  if (tsc.error || tsc.status !== 0) throw new Error(`${label}: tsc failed:\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
}

const verifySemantic = () =>
  run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s24-semantic.js'], 120000)

const SEM = 'main/search/semantic.ts'
const REUSE = '    if (row && row.model === embedder.model && row.dim === embedder.dim && row.contentHash === doc.hash) {'

const mutations = [
  {
    name: '关键词漏过公开分支内的敏感条目',
    file: 'main/search/index.ts',
    before: 'isEntryUnavailable(entry, vaultLocked)',
    after: 'isEntryUnavailable(entry, false)'
  },
  {
    name: '锁定导出漏过公开分支内的敏感条目',
    file: 'main/export/collect.ts',
    before: 'isEntryUnavailable(entry, vaultLocked)',
    after: 'isEntryUnavailable(entry, false)'
  },
  {"name": "软删留旧行", "file": "main/db/migrations.ts", "before": "primary_branch_id ON entry\n      WHEN NEW.deleted_at IS NOT NULL OR NEW.security", "after": "primary_branch_id ON entry\n      WHEN NEW.security"},
  {"name": "升级敏感留旧行", "file": "main/db/migrations.ts", "before": "OR NEW.security NOT IN ('public','shared')\n        OR NEW.primary", "after": "\n        OR NEW.primary"},
  {"name": "分支变敏感留旧行", "file": "main/db/migrations.ts", "before": "OR NEW.security NOT IN ('public','shared') OR NEW.role_id", "after": "OR NEW.role_id"},
  {"name": "角色软删留旧行", "file": "main/db/migrations.ts", "before": "ON role WHEN NEW.deleted_at IS NOT NULL", "after": "ON role WHEN 0"},
  {"name": "跳过存量修复", "file": "main/db/migrations.ts", "before": "DELETE FROM entry_embedding WHERE NOT EXISTS", "after": "DELETE FROM entry_embedding WHERE 0 AND NOT EXISTS"},
  {"name": "锁定再解锁放行旧结果", "file": "main/search/request.ts", "before": "epoch !== deps.lockEpoch()", "after": "epoch !== epoch"},
  {"name": "查询忽略并发写入", "file": "main/search/semantic.ts", "before": "options.checkSession?.()\n    checkWrites()", "after": "options.checkSession?.(); void checkWrites"},
  {"name": "同步忽略并发写入", "file": "main/search/semantic.ts", "before": "checkWrites()\n    for (const id of staleIds)", "after": "void checkWrites\n    for (const id of staleIds)"},
  {"name": "并发重复同步", "file": "main/search/semantic.ts", "before": "if (active?.embedder === embedder)", "after": "if (active?.embedder === embedder && Date.now() < 0)"},
  {
    name: '阈值失效：低分也通过（score + 1 >= minScore）',
    file: SEM,
    before: '    if (score >= minScore) {',
    after: '    if (score + 1 >= minScore) {'
  },
  {
    name: '相似度排序反向（升序）',
    file: SEM,
    before: '      (b.hit.score as number) - (a.hit.score as number) ||',
    after: '      (a.hit.score as number) - (b.hit.score as number) ||'
  },
  {
    name: '内容哈希不参与复用判断（内容改了也不重嵌入）',
    file: SEM,
    before: REUSE,
    after: '    if (row && row.model === embedder.model && row.dim === embedder.dim) {'
  },
  {
    name: '内容哈希比较恒不成立（未变条目每次重嵌入）',
    file: SEM,
    before: REUSE,
    after: '    if (row && row.model === embedder.model && row.dim === embedder.dim && row.contentHash === doc.text) {'
  },
  {
    name: '模型名不参与复用判断（换模型不重算）',
    file: SEM,
    before: REUSE,
    after: '    if (row && row.dim === embedder.dim && row.contentHash === doc.hash) {'
  },
  {
    name: '维度不参与复用判断（换维度不重算）',
    file: SEM,
    before: REUSE,
    after: '    if (row && row.model === embedder.model && row.contentHash === doc.hash) {'
  },
  {
    name: '不再属于索引集合的行不清理',
    file: SEM,
    before: "    for (const id of staleIds) db.prepare('DELETE FROM entry_embedding WHERE entry_id = :id').run({ id })",
    after: '    for (const id of staleIds) void id'
  },
  {
    name: '变敏感的条目仍写入持久化索引',
    file: SEM,
    before: '        if (isSensitiveLevel(entry.security) || entry.locked) continue',
    after: '        if (entry.locked) continue'
  },
  {
    name: '锁定时仍把敏感条目临时嵌入 / 加入候选（锁门反转）',
    file: SEM,
    before: '        if (vaultLocked) {\n          complete = false\n          continue\n        }',
    after: '        if (!vaultLocked) {\n          complete = false\n          continue\n        }'
  },
  {
    name: '重建不清空旧索引',
    file: SEM,
    before: "  db.prepare('DELETE FROM entry_embedding').run()",
    after: '  void db'
  },
  {
    name: '关键词命中不再标 match=keyword',
    file: 'main/search/index.ts',
    before: "        match: 'keyword',",
    after: "        match: 'semantic',"
  }
]

const files = [...new Set(mutations.map((mutation) => mutation.file))]
const originals = new Map(files.map((file) => [file, readFileSync(join(root, file), 'utf8')]))
const restore = () => {
  for (const [file, content] of originals) writeFileSync(join(root, file), content, 'utf8')
}

const started = Date.now()
let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const at = Date.now()
    const original = originals.get(mutation.file)
    assert.ok(original, `${mutation.file}: missing original`)
    assert.equal(
      original.split(mutation.before).length - 1,
      1,
      `${mutation.name}: target must occur exactly once in ${mutation.file}`
    )
    writeFileSync(join(root, mutation.file), original.replace(mutation.before, mutation.after), 'utf8')
    try {
      compile(label)
      const result = verifySemantic()
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: old behavior unexpectedly passed`)
      assert.match(output, /断言失败/, `${mutation.name}: failed at the wrong assertion:\n${tail(output)}`)
      caught += 1
      const line =
        output
          .split(/\r?\n/)
          .map((text) => text.trim())
          .find((text) => text.includes('断言失败')) ?? ''
      console.log(
        `PASS ${label} [${mutation.name}] (${((Date.now() - at) / 1000).toFixed(1)}s) -> ${line.slice(0, 160)}`
      )
    } finally {
      restore()
    }
  }
  for (const [file, content] of originals) {
    assert.equal(readFileSync(join(root, file), 'utf8'), content, `${file}: source was not restored`)
  }
  compile('restored green')
  const green = verifySemantic()
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  const passLine =
    greenOutput
      .split(/\r?\n/)
      .map((text) => text.trim())
      .find((text) => text.includes('✅')) ?? ''
  console.log(
    `PASS restored code: S24 semantic green (${caught}/${mutations.length} mutations caught) in ${(
      (Date.now() - started) /
      1000
    ).toFixed(1)}s`
  )
  if (passLine) console.log(passLine)
} finally {
  restore()
}
