import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEncryptedBackup } from '../main/backup/encrypted'
import { countAll } from '../main/backup/index'
import { RestoreSelectionStore, runRestoreSelection } from '../main/backup/restore-ui'
import { generateRecoveryCode } from '../main/crypto/recovery'
import { openAppDatabase } from '../main/db/index'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'second-brain-s22c-'))
  try {
    const source = join(root, 'source'), backups = join(root, 'backups'), targets = join(root, 'targets')
    mkdirSync(source); mkdirSync(targets)
    const dbPath = join(source, 'second-brain.db')
    const app = openAppDatabase(dbPath)
    const role = app.repos.roles.create({ name: '恢复码验收' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '隔离恢复' })
    const entry = app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '恢复码可用', bodyMd: '不需要备份密码' })
    const expectedCounts = countAll(app.db)
    const recovery = generateRecoveryCode()
    const another = generateRecoveryCode()
    const backup = await createEncryptedBackup({ db: app.db, sourcePath: dbPath, backupsRoot: backups, vaultMetaPath: join(source, 'vault.json'), password: '不会用于本次恢复 2026', recoveryText: recovery.text, appVersion: '0.1.0', schemaVersion: app.migration.to })
    const passwordOnly = await createEncryptedBackup({ db: app.db, sourcePath: dbPath, backupsRoot: join(root, 'password-only'), vaultMetaPath: join(source, 'vault.json'), password: '只有密码入口 2026', appVersion: '0.1.0', schemaVersion: app.migration.to })
    app.close()
    assert(backup.ok && backup.file !== null && passwordOnly.ok && passwordOnly.file !== null, '生成双钥匙与仅密码演示包')

    const selections = new RestoreSelectionStore()
    const selected = selections.create(31, backup.file)
    assert(selected.header.keySlots.join(',') === 'password,recovery', '摘要声明密码与恢复码两种钥匙')
    selections.selectParent(31, selected.selectionToken, targets)

    const malformedSecret = 'never-echo-this-recovery-secret'
    const malformed = await runRestoreSelection(selections, 31, { selectionToken: selected.selectionToken, targetName: 'malformed', key: { kind: 'recovery', value: malformedSecret } })
    assert(!malformed.ok && malformed.code === 'INVALID_INPUT' && /格式或校验/.test(malformed.message), '恢复码格式与校验位由主进程拒绝')
    assert(!malformed.ok && !`${malformed.message}${malformed.hint}`.includes(malformedSecret), '错误结果不回显恢复码原文')
    assert(!existsSync(join(targets, 'malformed')), '畸形恢复码不创建目标目录')

    const wrong = await runRestoreSelection(selections, 31, { selectionToken: selected.selectionToken, targetName: 'wrong', key: { kind: 'recovery', value: another.text } })
    assert(!wrong.ok && /恢复码不正确/.test(wrong.message), '格式正确但不匹配的恢复码明确失败')
    assert(!existsSync(join(targets, 'wrong')), '错误恢复码不留下目标目录')

    const restored = await runRestoreSelection(selections, 31, { selectionToken: selected.selectionToken, targetName: 'restored-by-code', key: { kind: 'recovery', value: `  ${recovery.text}\n` } })
    assert(restored.ok, '恢复码允许容错空白并完成隔离恢复')
    assert(existsSync(restored.databasePath) && existsSync(restored.completionMarkerPath), '恢复码成功仍要求数据库与完成标记')
    const restoredDb = openAppDatabase(restored.databasePath)
    assert(JSON.stringify(countAll(restoredDb.db)) === JSON.stringify(expectedCounts), '恢复码恢复后逐表数量不变')
    assert(restoredDb.repos.entries.get(entry.id)?.title === '恢复码可用', '恢复码恢复后普通内容可读')
    restoredDb.close()

    const passwordSelection = selections.create(32, passwordOnly.file)
    selections.selectParent(32, passwordSelection.selectionToken, targets)
    assert(passwordSelection.header.keySlots.join(',') === 'password', '仅密码包摘要不声明恢复码')
    const unsupported = await runRestoreSelection(selections, 32, { selectionToken: passwordSelection.selectionToken, targetName: 'unsupported', key: { kind: 'recovery', value: recovery.text } })
    assert(!unsupported.ok && unsupported.code === 'INVALID_INPUT' && /不支持所选/.test(unsupported.message), '主进程拒绝使用包未声明的恢复码槽')
    assert(!existsSync(join(targets, 'unsupported')), '未声明钥匙不会创建目标目录')

    const contract = readFileSync(join(process.cwd(), 'shared/backup-restore.ts'), 'utf8')
    assert(contract.includes("key: { kind: 'password' | 'recovery'; value: string }"), 'IPC 只传判别钥匙与临时值')
    const orchestration = readFileSync(join(process.cwd(), 'main/backup/restore-ui.ts'), 'utf8')
    assert(orchestration.includes('parseRecoveryCode(value).words.join') && orchestration.includes('恢复码格式或校验不正确'), '主进程复用恢复码解析器并屏蔽原词')
    assert(!orchestration.includes('recoveryText: string\n  expiresAt'), '选择会话不保存恢复码')
    const ui = readFileSync(join(process.cwd(), 'renderer/src/components/RestoreBackupPanel.vue'), 'utf8')
    assert(ui.includes("preview.header.keySlots.includes('recovery')") && ui.includes('restore-key-recovery'), '界面只按包内钥匙槽提供恢复码入口')
    assert(ui.includes("keyKind.value = picked.header.keySlots.includes('password') ? 'password' : 'recovery'") && ui.includes("v-if=\"preview && keyKind === 'password'\"") && ui.includes('v-else-if="preview"'), '仅恢复码包默认进入恢复码模式且不显示密码入口')
    assert(ui.includes('格式与校验位会在本机主进程验证') && !ui.includes("split(/\\s+/).length === 12"), '渲染层不复制恢复码业务校验')
    assert(ui.includes('clearCredentials()') && ui.includes('finally {\n    clearCredentials()'), '切换、重新选包和执行结束清空凭据')
    assert(!ui.includes('localStorage') && !ui.includes('sessionStorage'), '恢复面板不持久化凭据')
    console.log(`✅ S22C 恢复码入口验收通过：${checks} 项断言`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
void main()
