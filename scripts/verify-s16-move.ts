import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock } from 'node:test'
import { openAppDatabase } from '../main/db/index'
import { VaultError } from '../main/crypto/errors'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import type { EntryFieldCrypto } from '../main/repos/crypto'
import type { FieldValue, SecurityLevel } from '../shared/domain'
import { checkUnusedBranchKeys } from './fixtures/s16-branch-key-discard'

let checks = 0
function equal(a: unknown, b: unknown, message: string): void {
  checks++
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`断言失败：${message}：${JSON.stringify(a)} != ${JSON.stringify(b)}`)
}
const locked = new Set<string>()
const prefix = 'sbenc:v1:'
const seal = (b: string, e: string, f: string, p: string): string => {
  if (locked.has(b)) throw new VaultError('NO_KEY', '分支密钥不可用')
  return prefix + Buffer.from(JSON.stringify([b, e, f, p])).toString('base64')
}
const open = (b: string, e: string, f: string, v: string): string | null => {
  if (!v.startsWith(prefix)) return v
  if (locked.has(b)) return null
  const [branch, entry, field, plain] = JSON.parse(Buffer.from(v.slice(prefix.length), 'base64').toString()) as string[]
  if (branch !== b || entry !== e || field !== f) throw new Error('认证失败')
  return plain!
}
const crypto: EntryFieldCrypto = {
  isUnlocked: () => true, seal, open,
  sealValue: (b, e, f, v) => seal(b, e, f, JSON.stringify(v)),
  openValue: (b, e, f, v) => {
    if (typeof v !== 'string' || !v.startsWith(prefix)) return v as FieldValue
    const plain = open(b, e, f, v)
    return plain === null ? undefined : JSON.parse(plain) as FieldValue
  }
}
const dir = mkdtempSync(join(tmpdir(), 's16-move-'))
const app = openAppDatabase(join(dir, 'test.db'), { crypto })
try {
  const { roles, branches, entries, weights } = app.repos
  const role = roles.create({ name: '测试' })
  const make = (name: string, security: SecurityLevel) => branches.create({ roleId: role.id, name, securityOverride: security })
  const pub1 = make('public1', 'public'), pub2 = make('public2', 'public')
  const enc1 = make('encrypted1', 'encrypted'), enc2 = make('encrypted2', 'encrypted')
  const snapshot = (id: string, a: string, b: string) => ({
    entry: app.db.prepare('SELECT * FROM entry WHERE id = :id').get({ id }),
    history: app.db.prepare('SELECT * FROM entry_history WHERE entry_id = :id ORDER BY rowid').all({ id }),
    weights: [weights.get('branch', a), weights.get('branch', b)]
  })
  for (const damagedPart of ['entry', 'history'] as const) {
    const entry = entries.create({ primaryBranchId: pub1.id, title: '损坏前', fields: { valid: 1 } })
    entries.update(entry.id, { title: '损坏后' })
    const table = damagedPart === 'entry' ? 'entry' : 'entry_history'
    const column = damagedPart === 'entry' ? 'id' : 'entry_id'
    app.db.prepare(`UPDATE ${table} SET fields = :fields WHERE ${column} = :id`).run({ id: entry.id, fields: damagedPart === 'entry' ? '{broken' : '[]' })
    const before = snapshot(entry.id, pub1.id, enc1.id)
    let error: unknown
    try { entries.update(entry.id, { primaryBranchId: enc1.id, security: 'encrypted' }) } catch (e) { error = e }
    equal(error instanceof Error, true, `${damagedPart} 字段损坏时拒绝移动`)
    equal(snapshot(entry.id, pub1.id, enc1.id), before, `${damagedPart} 字段损坏全部回滚`)
  }
  for (const [source, target, security] of [[pub1, enc1, 'encrypted'], [enc1, pub1, 'public']] as const) {
    const entry = entries.create({ primaryBranchId: source.id, title: '空值一', fields: { empty: null }, security: source.security })
    equal(entries.get(entry.id)?.fields, { empty: null }, '当前合法空值可读取')
    entries.update(entry.id, { title: '空值二', fields: { empty: null } })
    equal(entries.listHistory(entry.id)[0]?.fields, { empty: null }, '历史合法空值可读取')
    entries.update(entry.id, { primaryBranchId: target.id, security })
    equal(entries.get(entry.id)?.fields, { empty: null }, '移动后当前空值可读取')
    equal(entries.listHistory(entry.id)[0]?.fields, { empty: null }, '移动后历史空值可读取')
  }
  for (const [source, target, finalSecurity] of [[pub1, pub2, 'public'], [pub1, enc1, 'encrypted'], [enc1, enc2, 'encrypted'], [enc1, pub2, 'public']] as const) {
    const entry = entries.create({ primaryBranchId: source.id, title: '标题一', bodyMd: '正文一', fields: { note: '字段一' }, security: source.security })
    entries.update(entry.id, { title: '标题二', bodyMd: '正文二', fields: { note: '字段二' } })
    entries.update(entry.id, { title: '标题三', bodyMd: '正文三', fields: { note: '字段三' } })
    const history = entries.listHistory(entry.id)
    const before = [weights.get('branch', source.id)?.refInCount ?? 0, weights.get('branch', target.id)?.refInCount ?? 0]
    const patch = { primaryBranchId: target.id, security: finalSecurity }
    entries.update(entry.id, patch)
    equal(entries.get(entry.id)?.primaryBranchId, target.id, '条目移动到目标分支')
    equal([entries.get(entry.id)?.title, entries.get(entry.id)?.bodyMd, entries.get(entry.id)?.fields], ['标题三', '正文三', { note: '字段三' }], '当前内容往返')
    equal(entries.listHistory(entry.id), history, '全部历史往返且移动不新增历史')
    equal([weights.get('branch', source.id)?.refInCount, weights.get('branch', target.id)?.refInCount], [before[0] + -1, before[1] + 1], '分支引用权重调整')
    const originalHistory = history.find((h) => h.title === '标题一')!
    const restored = entries.restoreHistory(entry.id, originalHistory.id)
    equal([restored.title, restored.bodyMd, restored.fields, restored.primaryBranchId], ['标题一', '正文一', { note: '字段一' }, target.id], '恢复旧版内容并保留目标分支')
    const savedCurrent = entries.listHistory(entry.id).find((h) => h.title === '标题三')!
    equal(Boolean(savedCurrent), true, '恢复前的当前版本被保存')
    const restoredBack = entries.restoreHistory(entry.id, savedCurrent.id)
    equal([restoredBack.title, restoredBack.bodyMd, restoredBack.fields, restoredBack.primaryBranchId], ['标题三', '正文三', { note: '字段三' }, target.id], '可恢复回移动后的版本')
    if (finalSecurity === 'encrypted') {
      const raw = JSON.stringify(snapshot(entry.id, source.id, target.id))
      for (const text of ['标题一', '正文一', '字段一', '标题二', '正文二', '字段二', '标题三', '正文三', '字段三']) equal(raw.includes(text), false, '加密目标原始行不含明文')
    }
  }
  for (const [source, target, security, lockBranch] of [[enc1, pub1, 'public', enc1], [pub1, enc1, 'encrypted', enc1]] as const) {
    const entry = entries.create({ primaryBranchId: source.id, title: '失败前', security: source.security })
    entries.update(entry.id, { title: '失败后' })
    const before = snapshot(entry.id, source.id, target.id)
    locked.add(lockBranch.id)
    let error: unknown
    const patch = { primaryBranchId: target.id, security }
    try { entries.update(entry.id, patch) } catch (e) { error = e }
    locked.delete(lockBranch.id)
    equal(error instanceof VaultError, true, '密钥不可用时拒绝移动')
    equal(snapshot(entry.id, source.id, target.id), before, '密钥不可用全部回滚')
  }
  const strict = make('strict 目标', 'strict')
  const mixed = entries.create({ primaryBranchId: pub1.id, title: '混合字段', fields: { count: 3, flag: true, empty: null } })
  const sameBefore = snapshot(mixed.id, pub1.id, strict.id).weights
  entries.update(mixed.id, { title: '同分支更新' })
  equal(snapshot(mixed.id, pub1.id, strict.id).weights, sameBefore, '同分支更新不调整权重')
  entries.update(mixed.id, { primaryBranchId: strict.id, security: 'strict' })
  equal(entries.get(mixed.id)?.fields, { count: 3, flag: true, empty: null }, 'strict 目标混合字段往返')
  equal(entries.listHistory(mixed.id)[0]?.fields, { count: 3, flag: true, empty: null }, 'strict 目标历史混合字段往返')
  const changed = entries.create({ primaryBranchId: pub1.id, title: '移动前', bodyMd: '旧内容' })
  entries.update(changed.id, { primaryBranchId: enc2.id, security: 'encrypted', title: '移动后' })
  equal(entries.listHistory(changed.id).map((h) => h.title), ['移动前'], '移动时修改内容的旧版也重包')
  equal(JSON.stringify(app.db.prepare('SELECT * FROM entry_history WHERE entry_id = :id').all({ id: changed.id })).includes('移动前'), false, '新历史不含明文')
  const denied = entries.create({ primaryBranchId: pub1.id, title: '密级约束' })
  const deniedBefore = snapshot(denied.id, pub1.id, enc1.id)
  let deniedError = false
  try { entries.update(denied.id, { primaryBranchId: enc1.id }) } catch { deniedError = true }
  equal(deniedError, true, '目标分支密级约束生效')
  equal(snapshot(denied.id, pub1.id, enc1.id), deniedBefore, '密级约束拒绝后不变')
  const damaged = entries.create({ primaryBranchId: enc1.id, title: '历史损坏一', security: 'encrypted' })
  entries.update(damaged.id, { title: '历史损坏二' })
  app.db.prepare('UPDATE entry_history SET title = :title WHERE entry_id = :id').run({ id: damaged.id, title: seal(enc2.id, damaged.id, 'title', '错误分支') })
  const damagedBefore = snapshot(damaged.id, enc1.id, pub1.id)
  let damagedError: unknown
  try { entries.update(damaged.id, { primaryBranchId: pub1.id, security: 'public', title: '新内容' }) } catch (e) { damagedError = e }
  equal(damagedError instanceof VaultError, true, '单个历史无法解密时拒绝')
  equal(snapshot(damaged.id, enc1.id, pub1.id), damagedBefore, '历史无法解密回滚新插入版本')
  const atomic = entries.create({ primaryBranchId: pub1.id, title: '事务一' })
  entries.update(atomic.id, { title: '事务二' })
  const beforeAtomic = snapshot(atomic.id, pub1.id, enc1.id)
  app.db.prepare(`CREATE TRIGGER fail_move BEFORE INSERT ON weight_stat WHEN NEW.target_id = '${enc1.id}' BEGIN SELECT RAISE(ABORT, 'injected'); END`).run()
  let failed = false
  const atomicPatch = { primaryBranchId: enc1.id, security: 'encrypted' as const, title: '事务三' }
  try { entries.update(atomic.id, atomicPatch) } catch { failed = true }
  app.db.prepare('DROP TRIGGER fail_move').run()
  equal(failed, true, '权重写入失败')
  equal(snapshot(atomic.id, pub1.id, enc1.id), beforeAtomic, '事务失败全部回滚')
  console.log(`✅ S16 移动验收通过：${checks} 项断言`)
} finally { app.close(); rmSync(dir, { recursive: true, force: true }) }


async function realVaultCheck(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 's16-real-vault-'))
  let vault: Vault | null = null
  const app = openAppDatabase(join(dir, 'test.db'), { crypto: lazyEntryCrypto(() => vault) })
  try {
    const { roles, branches, entries } = app.repos
    const role = roles.create({ name: '真实保险库' })
    const source = branches.create({ roleId: role.id, name: '敏感源', securityOverride: 'encrypted' })
    const target = branches.create({ roleId: role.id, name: '敏感目标', securityOverride: 'encrypted' })
    const store = new VaultStore(join(dir, 'vault'))
    const password = '真实保险库测试密码'
    vault = new Vault(store, app.db)
    await vault.initialize(password)
    const fresh = branches.create({ roleId: role.id, name: '首次密封失败', securityOverride: 'encrypted' })
    const readKey = () => app.db.prepare('SELECT crypto_ref AS key FROM branch WHERE id = :id').get({ id: fresh.id })?.key
    const failedKeys: Buffer[] = []
    const ensure = vault.ensureBranchKey.bind(vault)
    const track = mock.method(vault, 'ensureBranchKey', (branchId: string) => {
      const key = ensure(branchId)
      if (branchId === fresh.id && failedKeys.length === 0) failedKeys.push(key)
      return key
    })
    let failedCreate = false
    try {
      entries.create({ primaryBranchId: fresh.id, title: '角色外键失败', roleIds: ['missing-role'] })
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('FOREIGN KEY')) throw error
      failedCreate = true
    } finally {
      track.mock.restore()
    }
    equal(failedCreate, true, '首次加密后角色写入失败')
    equal(readKey() === null, true, '首次加密写入失败时分支密钥也回滚')
    equal(failedKeys[0]?.some((byte) => byte !== 0), true, '捕获到回滚前生成的真实分支密钥')
    const retry = entries.create({ primaryBranchId: fresh.id, title: '重试加密' })
    equal(typeof readKey(), 'string', '失败后重试时重新落盘分支密钥')
    equal(failedKeys[0]?.every((byte) => byte === 0), true, '替换缓存时已擦除回滚的分支密钥')
    vault.lock()
    vault = new Vault(store, app.db)
    await vault.unlock(password)
    equal(entries.get(retry.id)?.title, '重试加密', '重试加密内容重开保险库后仍可解密')
    const raced = branches.create({ roleId: role.id, name: '首次密钥写入竞争', securityOverride: 'encrypted' })
    const blocked = branches.create({ roleId: role.id, name: '首次密钥写入被阻', securityOverride: 'encrypted' })
    await checkUnusedBranchKeys(app.db, store, password, raced.id, blocked.id, equal)
    const entry = entries.create({ primaryBranchId: source.id, title: '旧版', fields: { empty: null } })
    entries.update(entry.id, { title: '新版', fields: { empty: null } })
    entries.update(entry.id, { primaryBranchId: target.id })
    equal(entries.get(entry.id)?.fields, { empty: null }, '真实保险库当前空值往返')
    const history = entries.listHistory(entry.id)[0]!
    equal(history.fields, { empty: null }, '真实保险库历史空值往返')
    entries.restoreHistory(entry.id, history.id)
    equal(entries.get(entry.id)?.fields, { empty: null }, '真实保险库恢复空值')
    const publicTarget = branches.create({ roleId: role.id, name: '公开目标' })
    const legacy = entries.create({ primaryBranchId: source.id, title: '迁移前', fields: { n: 1 } })
    entries.update(legacy.id, { title: '迁移后' })
    app.db.prepare('UPDATE entry SET title = :title, body_md = :body, fields = :fields WHERE id = :id')
      .run({ id: legacy.id, title: '旧明文', body: '正文', fields: '{"n":1}' })
    app.db.prepare('UPDATE entry_history SET title = :title, body_md = :body, fields = :fields WHERE entry_id = :id')
      .run({ id: legacy.id, title: '历史明文', body: '正文', fields: '{"n":1}' })
    const rawLegacy = () => ({
      entry: app.db.prepare('SELECT * FROM entry WHERE id = :id').get({ id: legacy.id }),
      history: app.db.prepare('SELECT * FROM entry_history WHERE entry_id = :id').all({ id: legacy.id }),
      weights: [app.repos.weights.get('branch', source.id), app.repos.weights.get('branch', publicTarget.id)]
    })
    const downgrade = entries.create({ primaryBranchId: publicTarget.id, title: '敏感条目', security: 'encrypted' })
    app.db.prepare('UPDATE entry SET title = :title, body_md = :body, fields = :fields WHERE id = :id')
      .run({ id: downgrade.id, title: '旧明文', body: '正文', fields: '{}' })
    const beforeDowngrade = app.db.prepare('SELECT * FROM entry WHERE id = :id').get({ id: downgrade.id })
    const legacyBefore = rawLegacy()
    vault.lock()
    let downgradeError: unknown
    try { entries.update(downgrade.id, { security: 'public' }) } catch (e) { downgradeError = e }
    equal(downgradeError instanceof VaultError, true, '旧明文敏感条目锁定时拒绝降密级')
    equal(app.db.prepare('SELECT * FROM entry WHERE id = :id').get({ id: downgrade.id }), beforeDowngrade, '拒绝降密级后原样不变')
    let legacyError: unknown
    try { entries.update(legacy.id, { primaryBranchId: publicTarget.id, security: 'public' }) } catch (e) { legacyError = e }
    equal(legacyError instanceof VaultError, true, '旧明文敏感条目锁定时拒绝移动')
    equal(rawLegacy(), legacyBefore, '旧明文敏感条目拒绝后原样不变')
    equal(entries.get(entry.id)?.locked, true, '真实保险库锁定仍被识别')
    equal(entries.listHistory(entry.id)[0]?.locked, true, '真实保险库历史锁定仍被识别')
    let error: unknown
    try { entries.update(entry.id, { primaryBranchId: source.id }) } catch (e) { error = e }
    equal(error instanceof VaultError, true, '真实保险库锁定时拒绝移动')
    console.log(`✅ S16 真实保险库验收通过：累计 ${checks} 项断言`)
  } finally { app.close(); rmSync(dir, { recursive: true, force: true }) }
}
void realVaultCheck().catch((error: unknown) => { console.error(error); process.exitCode = 1 })

