/**
 * S7 验收脚本：文件分类、逐条处理（文本走 AI / 图片不解析）、断点续传、确认入库。
 * 不联网：ChatClient 用假的。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { buildJob, classifyFile, confirmItems, processItem } from '../main/import/process'
import { createImportStore } from '../main/import/store'
import type { ChatClient } from '../main/ai/client'
import { contentPath } from '../main/storage/content-store'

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

function fakeClient(called: { count: number }, payload: unknown): ChatClient {
  return {
    async complete() {
      called.count += 1
      return JSON.stringify(payload)
    }
  }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s7-'))
  const app = openAppDatabase(join(dir, 'verify.db'))
  const { roles, branches } = app.repos

  const gamer = roles.create({ name: 'gamer' })
  const branch = branches.create({ roleId: gamer.id, name: '抽卡' })
  const secret = branches.create({ roleId: gamer.id, name: '严密', securityOverride: 'encrypted' })

  // 造几个文件
  const textPath = join(dir, '2026-03-14 抽卡.txt')
  writeFileSync(textPath, '第 47 抽出双黄，限定角色，心情很好。', 'utf8')
  const pngPath = join(dir, '屏幕截图 0314.png')
  writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]))
  const pdfPath = join(dir, '不支持.pdf')
  writeFileSync(pdfPath, 'x', 'utf8')

  // ── 分类 ───────────────────────────────────────────
  equal(classifyFile(textPath), 'text', 'txt 归为文本')
  equal(classifyFile(join(dir, 'a.md')), 'text', 'md 归为文本')
  equal(classifyFile(pngPath), 'image', 'png 归为图片')
  equal(classifyFile(join(dir, 'a.JPEG')), 'image', '大写扩展名也认')
  equal(classifyFile(pdfPath), null, 'pdf 不在支持范围')

  // ── 建任务 ─────────────────────────────────────────
  const job = buildJob({
    id: 'job-1',
    paths: [textPath, pngPath, pdfPath],
    roleId: gamer.id,
    branchId: branch.id
  })
  equal(job.items.length, 3, '每个文件一条')
  equal(job.items[0]?.status, 'pending', '文本待处理')
  equal(job.items[2]?.status, 'failed', '不支持的类型直接标失败')
  assert(String(job.items[2]?.error).includes('不支持'), '失败原因写清楚')

  // ── 处理文本（走 AI）────────────────────────────────
  const called = { count: 0 }
  const client = fakeClient(called, {
    title: '第 47 抽双黄',
    summary: '47 抽出限定',
    security: 'shared',
    branch_path: ['抽卡'],
    is_new_branch: false,
    template_name: null,
    new_template: null,
    fields: {},
    role_names: ['gamer']
  })

  const deps = { repos: app.repos, attachmentsRoot: join(dir, 'attachments'), client, roleId: gamer.id }

  const processed = await processItem(deps, job, job.items[0]!.id)
  equal(processed.items[0]?.status, 'ready', '文本处理成功')
  equal(processed.items[0]?.draft?.title, '第 47 抽双黄', '草稿来自 AI')
  equal(processed.items[0]?.draft?.branchId, branch.id, '分支对齐到当前分支')
  equal(called.count, 1, '文本确实调用了 AI')

  // ── 处理图片（不调 AI）──────────────────────────────
  const withImage = await processItem(deps, processed, processed.items[1]!.id)
  equal(withImage.items[1]?.status, 'ready', '图片处理成功')
  equal(withImage.items[1]?.draft?.title, '屏幕截图 0314', '图片标题取文件名去掉扩展名')
  equal(withImage.items[1]?.draft?.bodyMd, '', '图片正文留空（不解析）')
  equal(called.count, 1, '图片没有调用 AI')

  // ── 加密分支里不许批量提取文本 ──────────────────────
  const secretJob = buildJob({ id: 'job-secret', paths: [textPath], roleId: gamer.id, branchId: secret.id })
  const secretProcessed = await processItem(deps, secretJob, secretJob.items[0]!.id)
  equal(secretProcessed.items[0]?.status, 'failed', '加密分支里的文本导入被拒绝')
  assert(String(secretProcessed.items[0]?.error).includes('不调用云端 AI'), '拒绝原因写清楚')
  equal(called.count, 1, '被拒绝时没有发起请求')

  // ── 断点续传：任务落盘后能读回 ──────────────────────
  const store = createImportStore(join(dir, 'import-job.json'))
  await store.save(withImage)
  const reloaded = await store.load()
  equal(reloaded?.items.length, 3, '任务能从磁盘读回')
  equal(reloaded?.items[0]?.status, 'ready', '状态一起读回')
  await store.clear()
  equal(await store.load(), null, 'clear 之后读不到')

  // ── 确认入库：文本 + 图片 ──────────────────────────
  const before = app.repos.entries.listByBranch(branch.id).length
  const result = await confirmItems(deps, withImage, [
    withImage.items[0]!.id,
    withImage.items[1]!.id
  ])
  equal(result.created, 2, '两条都入库')
  equal(result.failed.length, 0, '没有失败')
  equal(withImage.items[0]?.status, 'imported', '文本标记已入库')
  equal(withImage.items[1]?.status, 'imported', '图片标记已入库')

  const entries = app.repos.entries.listByBranch(branch.id)
  equal(entries.length, before + 2, '分支下多了两条条目')

  const imageEntry = entries.find((entry) => entry.title === '屏幕截图 0314')
  assert(imageEntry !== undefined, '图片条目存在')
  const attachments = app.repos.attachments.listByEntry(imageEntry!.id)
  equal(attachments.length, 1, '图片挂成附件')
  assert(attachments[0]?.sha256.length === 64, '附件是内容寻址（sha256）')
  const exists = await import('node:fs/promises').then((fs) =>
    fs
      .stat(contentPath(join(dir, 'attachments'), attachments[0]!.sha256))
      .then(() => true)
      .catch(() => false)
  )
  assert(exists, '附件文件真的落盘了')

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S7 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S7 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
