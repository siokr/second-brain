import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { countAll } from '../main/backup/index'
import { createEncryptedBackup } from '../main/backup/encrypted'
import { MAX_RESTORE_PACKAGE_BYTES, RESTORE_SELECTION_TTL_MS, RestoreSelectionStore, previewRestorePackage, resolveNewRestoreTarget, runRestoreSelection, validateRestoreHeader } from '../main/backup/restore-ui'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}
function rejectsSync(fn: () => unknown, pattern: RegExp, message: string): void {
  let caught: unknown
  try { fn() } catch (error) { caught = error }
  assert(caught instanceof Error && pattern.test(caught.message), `${message}：${caught instanceof Error ? caught.message : '没有抛错'}`)
}
function writeHeaderMutation(source: string, target: string, mutate: (header: Record<string, unknown>) => void): void {
  const lines = readFileSync(source, 'utf8').trim().split('\n')
  const container = JSON.parse(Buffer.from(lines[1] ?? '', 'base64').toString('utf8')) as { header: Record<string, unknown> }
  mutate(container.header)
  writeFileSync(target, `${lines[0]}\n${Buffer.from(JSON.stringify(container), 'utf8').toString('base64')}\n`, 'utf8')
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'second-brain-s22b-'))
  try {
    const source = join(root, 'source'), backups = join(root, 'backups'), targets = join(root, 'targets')
    mkdirSync(source); mkdirSync(targets)
    const dbPath = join(source, 'second-brain.db')
    const app = openAppDatabase(dbPath)
    const role = app.repos.roles.create({ name: '恢复入口验收' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '演示数据' })
    app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '只进隔离目录', bodyMd: '当前库不切换' })
    const counts = countAll(app.db)
    const backup = await createEncryptedBackup({ db: app.db, sourcePath: dbPath, backupsRoot: backups, vaultMetaPath: join(source, 'vault.json'), password: '入口验收密码 2026', appVersion: '0.1.0', schemaVersion: app.migration.to })
    app.close()
    assert(backup.ok && backup.file !== null, '生成已验证的演示 .sbbak')

    const rawPreview = previewRestorePackage(backup.file)
    assert(rawPreview.fileName.endsWith('.sbbak'), '包选择结果只返回文件名')
    assert(rawPreview.header.schemaVersion > 0, '预览展示 schema 版本')
    assert(JSON.stringify(rawPreview.header.counts) === JSON.stringify(counts), '预览展示逐表记录数')
    assert(rawPreview.header.databaseBytes > 0 && rawPreview.header.hasVaultMeta === false, '预览展示大小与 vault 状态')
    assert(rawPreview.header.attachmentCount === 0 && rawPreview.header.attachmentBytes === 0, '无附件包预览明确显示 0 个、0 B')

    const validInspected = { header: rawPreview.header, needsRecovery: false }
    assert(validateRestoreHeader(validInspected).counts.length === counts.length, '合法外层包头通过运行时校验')
    const invalidHeaders: [string, (header: Record<string, unknown>) => void][] = [
      ['时间', h => { h.at = null }], ['应用版本', h => { h.appVersion = 'x'.repeat(65) }],
      ['schema', h => { h.schemaVersion = -1 }], ['数据库大小', h => { h.databaseBytes = Number.MAX_SAFE_INTEGER }],
      ['vault 标记', h => { h.hasVaultMeta = 'yes' }], ['计数数组', h => { h.counts = {} }],
      ['计数上限', h => { h.counts = Array.from({ length: 65 }, (_, i) => ({ table: `t${i}`, count: 0 })) }],
      ['非法表名', h => { h.counts = [{ table: '../x', count: 0 }] }],
      ['重复表名', h => { h.counts = [{ table: 'roles', count: 1 }, { table: 'roles', count: 1 }] }],
      ['非法记录数', h => { h.counts = [{ table: 'roles', count: -1 }] }],
      ['未知钥匙', h => { h.keySlots = ['password', 'other'] }], ['重复钥匙', h => { h.keySlots = ['password', 'password'] }]
    ]
    for (const [name, mutate] of invalidHeaders) {
      const path = join(root, `bad-${name}.sbbak`)
      writeHeaderMutation(backup.file, path, mutate)
      rejectsSync(() => previewRestorePackage(path), /备份包头/, `畸形${name}友好失败`)
    }
    const brokenContainer = join(root, 'broken-container.sbbak')
    writeFileSync(brokenContainer, 'sbbak:1\ne30=\n', 'utf8')
    rejectsSync(() => previewRestorePackage(brokenContainer), /格式不正确/, '缺少容器字段时友好失败')
    const oversized = join(root, 'oversized.sbbak')
    writeFileSync(oversized, 'sbbak:1\n', 'utf8'); truncateSync(oversized, MAX_RESTORE_PACKAGE_BYTES + 1)
    rejectsSync(() => previewRestorePackage(oversized), /超过 512 MB/, '超大包在读取前拒绝')

    for (const invalid of ['', '.', '..', 'nested/name', 'nested\\name']) rejectsSync(() => resolveNewRestoreTarget(targets, invalid), /目录名/, `拒绝非法目录名 ${JSON.stringify(invalid)}`)
    mkdirSync(join(targets, 'occupied'))
    rejectsSync(() => resolveNewRestoreTarget(targets, 'occupied'), /已经存在/, '拒绝已经存在的目标目录')

    const selections = new RestoreSelectionStore()
    const first = selections.create(7, backup.file)
    const second = selections.create(7, backup.file)
    rejectsSync(() => selections.claim(7, first.selectionToken), /失效/, '同窗口重新选包使旧 token 失效')
    rejectsSync(() => selections.claim(8, second.selectionToken), /失效/, '另一窗口不能复用 token')
    rejectsSync(() => selections.claim(7, second.selectionToken), /请先通过/, '必须由主进程目录选择器绑定父目录')
    selections.selectParent(7, second.selectionToken, targets)
    const sourceContract = readFileSync(join(process.cwd(), 'shared/backup-restore.ts'), 'utf8')
    assert(!sourceContract.includes('packagePath: string') && !sourceContract.includes('parentDir: string\n  targetName'), '渲染请求不含任意绝对源路径或父目录')
    const ipcSource = readFileSync(join(process.cwd(), 'main/ipc/backup.ts'), 'utf8')
    assert(ipcSource.indexOf('if (picked.canceled') < ipcSource.indexOf('restoreSelections.create'), '取消选择不会创建或替换主进程会话')

    const stale = selections.create(9, backup.file, 1)
    rejectsSync(() => selections.claim(9, stale.selectionToken, 1 + RESTORE_SELECTION_TTL_MS + 1), /过期/, '陈旧 token 到期失效')

    const short = await runRestoreSelection(selections, 7, { selectionToken: second.selectionToken, targetName: 'short-password', key: { kind: 'password', value: 'short' } })
    assert(!short.ok && short.code === 'INVALID_INPUT' && !existsSync(join(targets, 'short-password')), '短密码不创建目录')
    const wrong = await runRestoreSelection(selections, 7, { selectionToken: second.selectionToken, targetName: 'wrong-password', key: { kind: 'password', value: '错误入口密码 2026' } })
    assert(!wrong.ok && /密码/.test(wrong.message) && !existsSync(join(targets, 'wrong-password')), '错误密码可重试且无残留')
    const restored = await runRestoreSelection(selections, 7, { selectionToken: second.selectionToken, targetName: 'restored-copy', key: { kind: 'password', value: '  入口验收密码 2026  ' } })
    assert(restored.ok, '前后空格密码按 trim 后的同一值解密成功')
    assert(existsSync(restored.databasePath) && existsSync(restored.completionMarkerPath), '成功返回数据库与完成标记')
    const reused = await runRestoreSelection(selections, 7, { selectionToken: second.selectionToken, targetName: 'again', key: { kind: 'password', value: '入口验收密码 2026' } })
    assert(!reused.ok && /失效/.test(reused.message), '成功后 token 被消费，不能重复执行')

    const ui = readFileSync(join(process.cwd(), 'renderer/src/components/RestoreBackupPanel.vue'), 'utf8')
    assert(ui.includes('不会覆盖当前记忆库') && ui.includes('不会自动切换') && ui.includes('验证通过的附件会恢复到隔离目录'), '界面写明安全边界')
    assert(ui.includes('确认隔离恢复') && ui.includes('completionMarkerPath'), '界面确认并展示完成标记')
    assert(ui.includes("error.value = cause instanceof Error ? cause.message : '无法选择恢复位置。'"), '目录选择 IPC 拒绝会转成清晰界面错误')
    const orchestration = readFileSync(join(process.cwd(), 'main/backup/restore-ui.ts'), 'utf8')
    assert(orchestration.includes('const value = input.value.trim()') && orchestration.includes("password: value"), '密码只规范化一次并用规范值解密')
    assert(orchestration.includes('if (!existsSync(result.completionMarkerPath))'), '主进程只在完成标记存在时报告成功')
    console.log(`✅ S22B 恢复入口验收通过：${checks} 项断言`)
  } finally { rmSync(root, { recursive: true, force: true }) }
}
void main()
