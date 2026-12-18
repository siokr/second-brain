import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const target = resolve(ROOT, 'main/backup/restore.ts')
const mutations = [
  {
    name: '旧向量清理后仍要求 v5 原始行数',
    old: 'if (databaseVersion === 5) {',
    next: 'if (false && databaseVersion === 5) {',
    expect: '迁移改变了原表 entry_embedding 的行数'
  },
  {
    name: '允许覆盖已有恢复目标',
    old: 'mkdirSync(targetDir)',
    next: 'mkdirSync(targetDir, { recursive: true })',
    expect: '已有目标必须拒绝'
  },
  {
    name: '复用并清理预存同名前缀目录',
    old: 'mkdtempSync(join(parentDir, `.${basename(targetDir)}.restore-`))',
    next: '(void mkdtempSync, join(parentDir, `.${basename(targetDir)}.restore-preexisting`))',
    expect: 'ENOTEMPTY'
  },
  {
    name: '接受未来 schema',
    old: 'if (opened.header.schemaVersion > LATEST_VERSION) {',
    next: 'if (false && opened.header.schemaVersion > LATEST_VERSION) {',
    expect: '未来 schema 必须在落盘前拒绝'
  },
  {
    name: '接受空逐表计数',
    old: 'if (!hasCompleteCounts) throw new Error',
    next: 'if (false && !hasCompleteCounts) throw new Error',
    expect: '空 counts 必须失败'
  },
  {
    name: '拒绝可迁移的旧 schema',
    old: 'if (opened.header.schemaVersion > LATEST_VERSION) {',
    next: 'if (opened.header.schemaVersion !== LATEST_VERSION) {',
    expect: '备份 schema v3 高于当前支持'
  },
  {
    name: '省略最终完成标记',
    old: 'writeFileSync(completionMarkerPath, `${JSON.stringify({ version: 1, backupAt: opened.header.at, schemaVersion: opened.header.schemaVersion, attachmentCount: stats.count, attachmentBytes: stats.bytes })}\\n`, \'utf8\')',
    next: 'void completionMarkerPath',
    expect: '数据库与 vault 移入后最后写入恢复完成标记'
  }
]

function runVerify() {
  try {
    execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd: ROOT, stdio: 'pipe' })
    const output = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s22a-restore-drill.js'], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' })
    return { ok: true, output }
  } catch (error) {
    return { ok: false, output: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}

let passed = 0
for (const mutation of mutations) {
  const original = readFileSync(target, 'utf8')
  if (!original.includes(mutation.old)) throw new Error(`变异点失配：${mutation.name}`)
  writeFileSync(target, original.split(mutation.old).join(mutation.next), 'utf8')
  try {
    const result = runVerify()
    if (result.ok || !result.output.includes(mutation.expect)) {
      throw new Error(`${mutation.name} 未在预期断言变红\n${result.output}`)
    }
    passed += 1
    console.log(`✓ ${mutation.name}`)
  } finally {
    writeFileSync(target, original, 'utf8')
  }
}

const restored = runVerify()
if (!restored.ok) throw new Error(`源码恢复后未回绿\n${restored.output}`)
console.log(`✅ S22A 灾难恢复变异：${passed}/${mutations.length} 如期变红，恢复后回绿`)
