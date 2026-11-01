/**
 * S3 验收脚本（m1-plan）：能写正文、选分支、挂附件、存进库。
 *
 * 这里验的是"数据 + 文件"这条链路（条目正文落库、附件按 sha256 内容寻址落盘、重启读回）；
 * 界面本身由 `npm run dev` + 实拍验证，不在这里做 DOM 测试。
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { contentPath, saveContent } from '../main/storage/content-store'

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

const BODY = ['# 第一次抽卡记录', '', '攒了三周的石头，**十连双黄**。', '', '- 第一个：限定角色', '- 第二个：常驻五星'].join('\n')

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s3-'))
  const dbFile = join(dir, 'verify.db')
  const attachmentsRoot = join(dir, 'attachments')

  console.log(`临时库：${dbFile}`)
  console.log(`附件根：${attachmentsRoot}`)

  const bytes = new TextEncoder().encode('假装这是一张抽卡截图')
  const otherBytes = new TextEncoder().encode('另一张不同的截图')

  let entryId = ''
  let roleId = ''
  let branchId = ''
  let sha = ''

  // ── 写入：条目 + 附件 ───────────────────────────────
  {
    const app = openAppDatabase(dbFile)
    const { roles, branches, entries, attachments } = app.repos

    const role = roles.create({ name: 'gamer' })
    roleId = role.id
    branchId = branches.create({ roleId, name: '抽卡' }).id

    const entry = entries.create({
      primaryBranchId: branchId,
      title: '十连双黄',
      bodyMd: BODY,
      security: 'shared',
      roleIds: [roleId]
    })
    entryId = entry.id
    equal(entry.bodyMd, BODY, '正文原样保存（含 Markdown 标记）')

    const stored = await saveContent(attachmentsRoot, bytes)
    sha = stored.sha256
    equal(stored.sha256.length, 64, 'sha256 长度')
    equal(sha, createHash('sha256').update(bytes).digest('hex'), 'sha256 与内容一致')
    equal(stored.path, contentPath(attachmentsRoot, sha), '落盘路径是 <root>/<前2位>/<sha256>')
    assert(stored.written, '首次落盘写了文件')

    const again = await saveContent(attachmentsRoot, bytes)
    assert(!again.written, '同样的字节第二次不重复写盘')
    equal(again.path, stored.path, '内容寻址：同内容 → 同路径')

    const attachment = attachments.add({
      entryId,
      sha256: sha,
      filename: '十连双黄.png',
      mime: 'image/png',
      size: stored.size
    })
    equal(attachment.filename, '十连双黄.png', '附件元数据落库')
    equal(attachment.parsed, false, '图片默认不解析（D19）')

    const duplicate = attachments.add({ entryId, sha256: sha, filename: '重复.png', size: stored.size })
    equal(duplicate.id, attachment.id, '同一 entry 下同 sha256 不重复登记')

    const other = await saveContent(attachmentsRoot, otherBytes)
    assert(other.sha256 !== sha, '不同内容 → 不同 sha256')
    assert(other.written, '新内容确实写了盘')

    // 文件真的写到磁盘上了
    const info = statSync(stored.path)
    equal(info.size, bytes.byteLength, '磁盘文件大小与原始字节一致')
    equal(readFileSync(stored.path).equals(Buffer.from(bytes)), true, '磁盘文件内容与原始字节一致')

    app.close()
  }

  // ── 重启：读回 ─────────────────────────────────────
  {
    const app = openAppDatabase(dbFile)
    const { entries, attachments, branches } = app.repos

    const entry = entries.get(entryId)
    assert(entry !== null, '重启后条目还在')
    equal(entry?.title, '十连双黄', '标题读回')
    equal(entry?.bodyMd, BODY, '正文读回')
    equal(entry?.security, 'shared', '密级读回')

    const list = attachments.listByEntry(entryId)
    equal(list.length, 1, '重启后附件元数据还在')
    equal(list[0]?.sha256, sha, '附件 sha256 读回')

    const onDisk = contentPath(attachmentsRoot, sha)
    assert(statSync(onDisk).isFile(), '重启后附件文件仍在（内容寻址，不依赖数据库）')

    equal(branches.listByRole(roleId).length, 1, '分支读回')

    app.close()
  }

  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S3 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S3 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
