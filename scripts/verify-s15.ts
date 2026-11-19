/** S15 数据层验收：迁移、按变化留版、加密历史、恢复可撤回。 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { LATEST_VERSION } from '../main/db/migrations'
import { countAll } from '../main/backup/index'
import type { EntryFieldCrypto } from '../main/repos/crypto'
import type { FieldValue } from '../shared/domain'

interface HistoryView {
  id: string
  title: string
  bodyMd: string
  fields: Record<string, FieldValue>
}

let checks = 0

function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal(actual: unknown, expected: unknown, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

const prefix = 'sbenc:v1:'
const crypto: EntryFieldCrypto = {
  isUnlocked: () => true,
  seal: (_branchId, _entryId, _field, plain) => `${prefix}${Buffer.from(plain).toString('base64')}`,
  open: (_branchId, _entryId, _field, stored) =>
    stored.startsWith(prefix) ? Buffer.from(stored.slice(prefix.length), 'base64').toString() : stored,
  sealValue: (_branchId, _entryId, _key, value) =>
    `${prefix}${Buffer.from(JSON.stringify(value)).toString('base64')}`,
  openValue: (_branchId, _entryId, _key, stored) => {
    if (typeof stored !== 'string' || !stored.startsWith(prefix)) return stored as FieldValue
    return JSON.parse(Buffer.from(stored.slice(prefix.length), 'base64').toString()) as FieldValue
  }
}

function main(): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s15-'))
  const app = openAppDatabase(join(dir, 'verify.db'), { crypto })
  try {
    const { roles, branches, templates, entries } = app.repos
    // 用“期望中的接口”驱动红灯；生产类型会在实现阶段补上。
    const historyEntries = entries as typeof entries & {
      listHistory(entryId: string): HistoryView[]
      restoreHistory(entryId: string, historyId: string): unknown
    }
    assert(app.migration.to === LATEST_VERSION, `迁移到最新 schema v${LATEST_VERSION}`)
    assert(app.migration.applied.includes(3), '新库执行 entry-history 迁移')
    const columns = app.db.prepare('PRAGMA table_info(entry_history)').all<{ name: string }>().map((row) => row.name)
    equal(
      columns,
      ['id', 'entry_id', 'title', 'body_md', 'template_id', 'fields', 'created_at'],
      'entry_history 只保存 D34 指定的正文版本字段'
    )
    assert(countAll(app.db).some((item) => item.table === 'entry_history'), '备份可还原校验包含版本历史表')

    const role = roles.create({ name: 'gamer' })
    const branch = branches.create({ roleId: role.id, name: '抽卡' })
    const template = templates.list().find((item) => item.name === '抽卡记录')!
    const entry = entries.create({
      primaryBranchId: branch.id,
      title: '第一版',
      bodyMd: '正文一',
      templateId: template.id,
      fields: { pulls: 10 },
      roleIds: [role.id]
    })

    equal(historyEntries.listHistory(entry.id), [], '新建条目不制造重复历史')
    entries.update(entry.id, { title: '第一版', bodyMd: '正文一', fields: { pulls: 10 } })
    equal(historyEntries.listHistory(entry.id), [], '原样保存不新增历史')

    entries.update(entry.id, { title: '第二版', bodyMd: '正文二', fields: { pulls: 20 } })
    const firstHistory = historyEntries.listHistory(entry.id)
    equal(firstHistory.length, 1, '内容变化时留一版')
    equal(
      { title: firstHistory[0]?.title, bodyMd: firstHistory[0]?.bodyMd, fields: firstHistory[0]?.fields },
      { title: '第一版', bodyMd: '正文一', fields: { pulls: 10 } },
      '历史保存的是更新前内容'
    )

    entries.update(entry.id, { security: 'shared', roleIds: [role.id] })
    equal(historyEntries.listHistory(entry.id).length, 1, '只改密级或角色不新增正文历史')

    const historyId = firstHistory[0]!.id
    historyEntries.restoreHistory(entry.id, historyId)
    equal(entries.get(entry.id)?.title, '第一版', '恢复后旧版成为当前内容')
    const afterRestore = historyEntries.listHistory(entry.id)
    equal(afterRestore.length, 2, '恢复前先保存当前内容，历史不被覆盖')
    equal(afterRestore[0]?.title, '第二版', '恢复动作留下可撤回的当前版')

    const secretBranch = branches.create({ roleId: role.id, name: '秘密', securityOverride: 'encrypted' })
    const secret = entries.create({
      primaryBranchId: secretBranch.id,
      title: '秘密一',
      bodyMd: '不能明文落盘',
      fields: { note: '也要密封' },
      roleIds: [role.id],
      security: 'encrypted'
    })
    entries.update(secret.id, { title: '秘密二', bodyMd: '第二份密文', fields: { note: '仍密封' } })
    const raw = app.db
      .prepare('SELECT title, body_md AS bodyMd, fields FROM entry_history WHERE entry_id = :entryId')
      .get<{ title: string; bodyMd: string; fields: string }>({ entryId: secret.id })
    assert(raw?.title.startsWith(prefix), '敏感标题历史以密文落盘')
    assert(raw?.bodyMd.startsWith(prefix), '敏感正文历史以密文落盘')
    assert(!raw?.fields.includes('也要密封'), '敏感字段历史不含明文')
    equal(historyEntries.listHistory(secret.id)[0]?.title, '秘密一', '解锁后历史正常解密读取')

    console.log(`\n✅ S15 数据层验收通过：${checks} 项断言`)
  } finally {
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

main()
