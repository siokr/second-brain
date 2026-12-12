import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const mutations = [
  { name: '包含已删除附件', file: 'main/backup/attachments.ts', from: 'WHERE a.deleted_at IS NULL AND e.deleted_at IS NULL', to: 'WHERE e.deleted_at IS NULL', expect: '只收集有效引用且按内容去重' },
  { name: '包含已删除条目的附件', file: 'main/backup/attachments.ts', from: 'WHERE a.deleted_at IS NULL AND e.deleted_at IS NULL', to: 'WHERE a.deleted_at IS NULL', expect: '条目软删除时即使附件记录仍有效也不打包' },
  { name: '跳过源附件哈希校验', file: 'main/backup/attachments.ts', from: 'if (hash(bytes) !== row.sha256)', to: 'if (false && hash(bytes) !== row.sha256)', expect: '同大小损坏附件使备份失败' },
  { name: '允许非法附件指纹', file: 'main/backup/attachments.ts', from: "const SHA256 = /^[0-9a-f]{64}$/", to: 'const SHA256 = /^.*$/', expect: '数据库非法指纹不能穿越附件根' },
  { name: '允许重复附件体', file: 'main/backup/attachments.ts', from: 'if (seen.has(item.sha256))', to: 'if (false && seen.has(item.sha256))', expect: '重复 SHA 被拒绝' },
  { name: '取消单附件上限', file: 'main/backup/attachments.ts', from: 'value > MAX_BACKUP_ATTACHMENT_BYTES', to: 'false', expect: '单附件超限被拒绝' },
  { name: '取消附件数量上限', file: 'main/backup/attachments.ts', from: 'count > MAX_BACKUP_ATTACHMENT_COUNT', to: 'false', expect: '4097 件在分配前拒绝' },
  { name: '取消附件总量上限', file: 'main/backup/attachments.ts', from: 'bytes > MAX_BACKUP_ATTACHMENTS_BYTES', to: 'false', expect: '附件总量超过 96 MiB 时在编码前拒绝' },
  { name: '跳过最终包编码前估算', file: 'main/backup/package.ts', from: 'assertEstimatedPackageSize(options, vaultBytes)', to: 'if (false) assertEstimatedPackageSize(options, vaultBytes)', expect: '最终包估算在数据库 base64 编码前失败' },
  { name: '允许符号链接备份包', file: 'main/backup/safe-file.ts', from: 'lstatSync(resolved)', to: 'lstatSync(realpathSync.native(resolved))', all: true, expect: '恢复核心拒绝符号链接备份包' },
  { name: '跳过数据库读前上限', file: 'main/backup/safe-file.ts', from: 'before.size > options.maxBytes)', to: "before.size > options.maxBytes && options.label !== '数据库快照')", expect: '数据库快照在读取前执行上限' },
  { name: '跳过vault读前上限', file: 'main/backup/safe-file.ts', from: 'before.size > options.maxBytes)', to: "before.size > options.maxBytes && options.label !== 'vault.json')", expect: 'vault.json 在读取前执行上限' },
  { name: '备份包读取上限多放一字节', file: 'main/backup/encrypted.ts', from: 'maxBytes, label: \'备份包\'', to: 'maxBytes: maxBytes + 1, label: \'备份包\'', expect: '备份列表与验证共用的包读取执行读前上限' },
  { name: '验证标记读取上限多放一字节', file: 'main/backup/encrypted.ts', from: 'maxBytes, label: \'备份验证标记\'', to: 'maxBytes: maxBytes + 1, label: \'备份验证标记\'', expect: '备份清理标记执行读前上限' },
  { name: '不核对数据库附件引用', file: 'main/backup/restore.ts', from: 'if (opened.header.attachmentCount !== undefined) validateDatabaseAttachmentManifest(raw, opened.attachments)', to: 'if (opened.header.attachmentCount !== undefined && false) validateDatabaseAttachmentManifest(raw, opened.attachments)', expect: '新包不能遗漏数据库引用的附件体' },
  { name: '完成标记不绑定附件统计', file: 'main/backup/restore.ts', from: ', attachmentCount: stats.count, attachmentBytes: stats.bytes', to: '', expect: '完成标记绑定附件数与字节' },
  { name: '不写附件内容', file: 'main/backup/restore.ts', from: 'if (opened.attachments.length > 0) materializeBackupAttachments(stagingAttachmentsPath, opened.attachments)', to: 'if (false) materializeBackupAttachments(stagingAttachmentsPath, opened.attachments)', expect: 'ENOENT' }
]

function verify() {
  try {
    execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd: root, stdio: 'pipe' })
    const output = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s22d1-attachment-backup.js'], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
    return { ok: true, output }
  } catch (error) {
    return { ok: false, output: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}

let caught = 0
for (const mutation of mutations) {
  const path = resolve(root, mutation.file), original = readFileSync(path, 'utf8')
  if (!original.includes(mutation.from)) throw new Error(`变异点失配：${mutation.name}`)
  writeFileSync(path, mutation.all ? original.replaceAll(mutation.from, mutation.to) : original.replace(mutation.from, mutation.to), 'utf8')
  try {
    const result = verify()
    if (result.ok || !result.output.includes(mutation.expect)) throw new Error(`${mutation.name} 未按预期变红\n${result.output}`)
    caught += 1
    console.log(`✓ ${mutation.name}`)
  } finally {
    writeFileSync(path, original, 'utf8')
  }
}
const restored = verify()
if (!restored.ok) throw new Error(`源码恢复后未回绿\n${restored.output}`)
console.log(`✅ S22D1 附件灾备变异：${caught}/${mutations.length} 先红后绿`)
