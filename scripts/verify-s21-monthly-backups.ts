import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { MONTHLY_ARCHIVE_LIMIT, PACKAGE_FILENAME, VERIFIED_MARKER_FILENAME, pruneEncryptedBackups } from '../main/backup/encrypted'

let checks = 0
function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}
function makePackage(root: string, id: string, at: number, verified = true): string {
  const dir = join(root, id)
  mkdirSync(dir, { recursive: true })
  const content = `package-${id}`
  writeFileSync(join(dir, PACKAGE_FILENAME), content, 'utf8')
  if (verified) writeFileSync(join(dir, VERIFIED_MARKER_FILENAME), JSON.stringify({ version: 1, at, sha256: createHash('sha256').update(content).digest('hex') }), 'utf8')
  return dir
}
function monthKey(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${date.getMonth()}`
}

const root = mkdtempSync(join(tmpdir(), 'second-brain-s21-'))
try {
  const successful: { dir: string; at: number; late: boolean }[] = []
  for (let offset = 0; offset < 15; offset += 1) {
    const year = 2025 + Math.floor(offset / 12)
    const month = offset % 12
    for (const day of [3, 24]) {
      const at = new Date(year, month, day, 3).getTime()
      successful.push({ dir: makePackage(root, `${year}-${String(month + 1).padStart(2, '0')}-${day}`, at), at, late: day === 24 })
    }
  }
  const failedDir = makePackage(root, 'failed-unverified', new Date(2024, 0, 1).getTime(), false)
  const corruptDir = makePackage(root, 'corrupt-proof', new Date(2024, 1, 1).getTime(), false)
  writeFileSync(join(corruptDir, VERIFIED_MARKER_FILENAME), '{broken', 'utf8')
  const notesDir = makePackage(root, 'old-with-notes', new Date(2024, 2, 1).getTime())
  writeFileSync(join(notesDir, 'keep-me.txt'), 'user file', 'utf8')
  const replacedDir = makePackage(root, 'replaced-after-verification', new Date(2024, 3, 1).getTime())
  writeFileSync(join(replacedDir, PACKAGE_FILENAME), 'failed replacement', 'utf8')
  const staleMarkerDir = makePackage(root, 'failed-with-stale-marker', new Date(2024, 4, 1).getTime())
  writeFileSync(join(staleMarkerDir, VERIFIED_MARKER_FILENAME), JSON.stringify({ version: 1, at: new Date(2024, 4, 1).getTime(), sha256: '0'.repeat(64) }), 'utf8')

  const removed = pruneEncryptedBackups(root, 3)
  assert(MONTHLY_ARCHIVE_LIMIT === 12, '月归档上限固定为最近 12 个有成功备份的月份')
  const left = successful.filter((item) => existsSync(join(item.dir, PACKAGE_FILENAME)))
  assert(new Set(left.filter((item) => item.late).map((item) => monthKey(item.at))).size === 12, '保留 12 个有成功备份的自然月')
  const sorted = [...successful].sort((a, b) => b.at - a.at)
  for (const recent of sorted.slice(0, 3)) assert(existsSync(join(recent.dir, PACKAGE_FILENAME)), '最近 N 份独立保留')
  for (const key of [...new Set(sorted.map((item) => monthKey(item.at)))].slice(0, 12)) {
    const latest = successful.filter((item) => monthKey(item.at) === key).sort((a, b) => b.at - a.at)[0]!
    assert(existsSync(join(latest.dir, PACKAGE_FILENAME)), `保留 ${key} 最后一份成功包`)
  }
  assert(!existsSync(join(successful[0]!.dir, PACKAGE_FILENAME)), '超过最近 12 个成功月份的旧归档被清理')
  assert(existsSync(join(failedDir, PACKAGE_FILENAME)), '没有成功验证标记的失败包不得删除')
  assert(existsSync(join(corruptDir, PACKAGE_FILENAME)), '验证标记损坏的包不得删除')
  assert(existsSync(join(replacedDir, PACKAGE_FILENAME)), '包内容被替换后旧验证标记失效，不得删除')
  assert(existsSync(join(staleMarkerDir, PACKAGE_FILENAME)), '失败后残留的旧验证标记不得让包参与清理')
  assert(existsSync(join(notesDir, 'keep-me.txt')), '清理时不得删除同目录的非 .sbbak 文件')
  assert(!existsSync(join(notesDir, PACKAGE_FILENAME)), '可清理的旧 .sbbak 本体已删除')
  assert(removed.includes(notesDir), '返回值保持原 API 的目录路径')
  assert(readFileSync(join(notesDir, 'keep-me.txt'), 'utf8') === 'user file', '非备份文件内容不变')
  assert(readdirSync(failedDir).includes(PACKAGE_FILENAME), '失败包目录保持原样')
  console.log(`✅ S21 月度备份归档验收通过：${checks} 项断言`)
} finally {
  rmSync(root, { recursive: true, force: true })
}
