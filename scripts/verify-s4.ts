/**
 * S4 验收脚本：模板 CRUD、模板合并（字段对齐 + 历史数据重映射）、按模板存字段、条目编辑/删除。
 *
 * 字段类型渲染与表单交互由界面端到端（CDP）验证；这里验数据侧的不变量。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import type { TemplateField } from '../shared/domain'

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

function throws(fn: () => unknown, message: string): void {
  let caught: unknown = null
  try {
    fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
}

function main(): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s4-'))
  const app = openAppDatabase(join(dir, 'verify.db'))
  const { roles, branches, templates, entries, weights } = app.repos

  const role = roles.create({ name: 'gamer' })
  const branch = branches.create({ roleId: role.id, name: '抽卡' })

  /*
   * 迁移 v2 起，空库自带 3 个预置模板（用户反馈 #7「先自带几个常用模板」）。
   * 所以「模板总数」必须写成「基线 + 本次新建」——把 2 写死会在预置模板上线
   * 当天变红，而红的原因是错的：模板 CRUD 一点没坏，是断言把"库里本来有什么"
   * 当成了常量。
   */
  const presetCount = templates.list().length
  equal(presetCount, 3, '空库自带 3 个预置模板（迁移 v2）')
  equal(
    templates.list().map((item) => item.name).sort(),
    ['日记', '抽卡记录', '读书笔记'].sort(),
    '预置模板是抽卡记录 / 日记 / 读书笔记'
  )

  // ── 模板 CRUD ──────────────────────────────────────
  const gachaFields: TemplateField[] = [
    { key: 'pulls', type: 'number', label: '抽数' },
    { key: 'got', type: 'boolean', label: '是否出货' }
  ]
  const gacha = templates.create({ name: '抽卡记录', fields: gachaFields })
  equal(gacha.fields.length, 2, '模板字段落库')

  const mood = templates.create({
    name: '心情记录',
    fields: [
      { key: 'pulls', type: 'number' },
      { key: 'mood', type: 'rating', max: 5 }
    ]
  })
  equal(templates.list().length, presetCount + 2, '新建的两个模板都列出来了')

  const renamed = templates.update(gacha.id, { name: '抽卡记录 v2' })
  equal(renamed.name, '抽卡记录 v2', '模板改名')

  // ── 带模板与字段的条目 ─────────────────────────────
  const entry = entries.create({
    primaryBranchId: branch.id,
    title: '十连双黄',
    bodyMd: '正文',
    templateId: gacha.id,
    fields: { pulls: 10, got: true },
    roleIds: [role.id]
  })
  equal(entry.templateId, gacha.id, '条目挂上模板')
  equal(entry.fields, { pulls: 10, got: true }, '字段值原样保存')

  // ── 条目编辑：改标题 / 字段 / 换模板 ────────────────
  const updated = entries.update(entry.id, {
    title: '十连双黄（已复核）',
    fields: { pulls: 12, got: false, note: '补记' },
    templateId: mood.id
  })
  equal(updated.title, '十连双黄（已复核）', '条目改标题')
  equal(updated.fields, { pulls: 12, got: false, note: '补记' }, '条目改字段（未在模板里的 key 也保留）')
  equal(updated.templateId, mood.id, '条目换模板')

  // ── 模板合并：字段对齐 + 历史重映射 ─────────────────
  // 把刚改过模板的条目挪回 gacha，再合并 gacha → mood，验证两者都被重映射
  entries.update(entry.id, { templateId: gacha.id })

  entries.update(entry.id, { templateId: mood.id })
  templates.merge(gacha.id, mood.id)

  const merged = templates.get(mood.id)
  assert(merged !== null, '合并后目标模板还在')
  equal(
    merged?.fields.map((field) => field.key),
    ['pulls', 'mood', 'got'],
    '同名字段不重复，源模板独有字段追加到目标末尾'
  )
  equal(templates.get(gacha.id), null, '源模板已软删除')

  const remapped = entries.get(entry.id)
  equal(remapped?.templateId, mood.id, '历史条目已指向目标模板')
  equal(remapped?.fields.note, '补记', '字段值不因合并丢失')

  // 合并到自己身上要拒绝
  throws(() => templates.merge(mood.id, mood.id), '不能把模板合并到自己身上')

  // ── 条目删除 ───────────────────────────────────────
  const before = weights.get('branch', branch.id)?.refInCount ?? 0
  assert(before >= 1, '分支挂载计数已建立')
  entries.softDelete(entry.id)
  equal(entries.listByBranch(branch.id).length, 0, '删除后不再列出')
  equal(weights.get('branch', branch.id)?.refInCount, before - 1, '删除条目后分支挂载计数回落')

  // ── 模板删除 ───────────────────────────────────────
  templates.softDelete(mood.id)
  equal(templates.list().length, presetCount, '删除自建模板后只剩预置的 3 个')

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S4 验收通过：${checks} 项断言`)
}

try {
  main()
} catch (err) {
  console.error('\n❌ S4 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
}
