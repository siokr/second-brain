import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const mutations = [
  {
    name: '取消月归档保留',
    file: 'main/backup/encrypted.ts',
    verify: 'out/verify/scripts/verify-s21-monthly-backups.js',
    old: 'slice(0, MONTHLY_ARCHIVE_LIMIT)',
    next: 'slice(0, 0)',
    expect: '保留 12 个有成功备份的自然月'
  },
  {
    name: '递归删除整个备份目录',
    file: 'main/backup/encrypted.ts',
    verify: 'out/verify/scripts/verify-s21-monthly-backups.js',
    old: "      rmSync(old.file, { force: true })\n      rmSync(old.marker, { force: true })",
    next: "      rmSync(old.dir, { recursive: true, force: true })\n      if (false) rmSync(old.marker, { force: true })",
    expect: '不得删除同目录的非 .sbbak 文件'
  },
  {
    name: '验证标记不绑定包内容',
    file: 'main/backup/encrypted.ts',
    verify: 'out/verify/scripts/verify-s21-monthly-backups.js',
    old: "typeof proof.sha256 === 'string' && proof.sha256 === actualSha256",
    next: "typeof proof.sha256 === 'string' && (proof.sha256 === actualSha256 || true)",
    expect: '包内容被替换后旧验证标记失效'
  },
  {
    name: '同毫秒只检查已删除的快照文件',
    file: 'main/backup/index.ts',
    verify: 'out/verify/scripts/verify-s10.js',
    old: 'while (existsSync(dir))',
    next: "while (existsSync(join(dir, 'second-brain.db')))",
    expect: '快照文件删除后仍按目录存在判碰撞'
  },
  {
    name: '成功标记不写包指纹',
    file: 'main/backup/encrypted.ts',
    verify: 'out/verify/scripts/verify-s10.js',
    old: '{ version: 1, at: header.at, sha256 }',
    next: "{ version: 1, at: header.at, sha256: sha256.slice(1) }",
    expect: '验证标记 SHA-256 绑定当前包内容'
  }
]

function runVerify(script) {
  try {
    execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd: ROOT, stdio: 'pipe' })
    const output = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', script], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' })
    return { ok: true, output }
  } catch (error) {
    return { ok: false, output: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}

let passed = 0
for (const mutation of mutations) {
  const target = resolve(ROOT, mutation.file)
  const original = readFileSync(target, 'utf8')
  if (!original.includes(mutation.old)) throw new Error(`变异点失配：${mutation.name}`)
  writeFileSync(target, original.replace(mutation.old, mutation.next), 'utf8')
  try {
    const result = runVerify(mutation.verify)
    if (result.ok || !result.output.includes(mutation.expect)) throw new Error(`${mutation.name} 未在预期断言变红\n${result.output}`)
    passed += 1
    console.log(`✓ ${mutation.name}`)
  } finally {
    writeFileSync(target, original, 'utf8')
  }
}

const restored = runVerify('out/verify/scripts/verify-s21-monthly-backups.js')
const restoredS10 = runVerify('out/verify/scripts/verify-s10.js')
if (!restored.ok || !restoredS10.ok) throw new Error(`源码恢复后未回绿\n${restored.output}\n${restoredS10.output}`)
console.log(`✅ S21 月度归档变异：${passed}/${mutations.length} 如期变红，恢复后回绿`)
