/**
 * S5 验收脚本：只读镜像（目录结构、frontmatter、附件、加密分支占位、去重与清理）。
 * 不碰真实库：全部在临时目录里。
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { syncMirror } from '../main/mirror/sync'
import { saveContent } from '../main/storage/content-store'
import { createTestEntryCrypto } from './lib/test-entry-crypto'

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

function exists(path: string): boolean {
  return statSync(path).isFile()
}

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s5-'))
  const root = join(dir, '记忆库')
  const attachmentsRoot = join(dir, 'attachments')
  /* S8.4 起加密分支里的条目需要加密层。用快速适配器：真 AES-GCM，跳过 scrypt。 */
  const entryCrypto = createTestEntryCrypto()
  const app = openAppDatabase(join(dir, 'verify.db'), { crypto: entryCrypto })

  const { roles, branches, entries, templates, attachments } = app.repos

  const gamer = roles.create({ name: 'gamer' })
  const work = roles.create({ name: '社畜' })
  const game = branches.create({ roleId: gamer.id, name: '游戏' })
  const gacha = branches.create({ roleId: gamer.id, parentId: game.id, name: '抽卡' })
  const secret = branches.create({ roleId: gamer.id, name: '严密', securityOverride: 'encrypted' })
  const workBranch = branches.create({ roleId: work.id, name: '项目' })

  const template = templates.create({
    name: '抽卡记录',
    fields: [
      { key: 'pulls', type: 'number' },
      { key: 'got', type: 'boolean' }
    ]
  })

  const entry = entries.create({
    primaryBranchId: gacha.id,
    title: '十连/双黄', // 故意带斜杠，验证文件名清洗
    bodyMd: '正文第一行\n\n- 列表项',
    templateId: template.id,
    fields: { pulls: 47, got: true },
    roleIds: [gamer.id, work.id],
    security: 'shared'
  })

  const secretEntry = entries.create({
    primaryBranchId: secret.id,
    title: '不该出现的明文',
    bodyMd: '机密正文',
    roleIds: [gamer.id]
  })

  entries.create({
    primaryBranchId: workBranch.id,
    title: '周报',
    bodyMd: '本周做了什么',
    roleIds: [work.id]
  })

  const stored = await saveContent(attachmentsRoot, new TextEncoder().encode('截图内容'))
  attachments.add({ entryId: entry.id, sha256: stored.sha256, filename: 'shot.png', mime: 'image/png', size: stored.size })

  // 给条目挂一条旁支引用，验证 refs 会写进 frontmatter
  app.repos.refs.add({ entryId: entry.id, branchId: workBranch.id, note: '跨角色引用' })

  // ── 第一次同步 ─────────────────────────────────────
  const first = await syncMirror(app.repos, root, attachmentsRoot)
  equal(first.visibleEntries, 2, '明文分支里共 2 条会被导出（加密分支不计）')
  assert(first.filesWritten >= 4, '至少写了 2 个 md + 1 个附件 + 1 个占位')
  assert(first.hasHidden, '有加密分支只留占位')

  const gachaDir = join(root, 'gamer', '游戏', '抽卡')
  const files = listFiles(gachaDir)
  const mdName = files.find((name) => name.endsWith('.md'))
  assert(Boolean(mdName), '抽卡目录下有 md 文件')
  assert(!String(mdName).includes('/'), '文件名里的斜杠被清洗')
  assert(String(mdName).startsWith(String(new Date(entry.createdAt).getFullYear())), '文件名以日期开头')

  const content = readFileSync(join(gachaDir, mdName as string), 'utf8')
  assert(content.startsWith('---'), '有 frontmatter')
  assert(content.includes(`id: ${entry.id}`), 'frontmatter 带 id')
  assert(content.includes('security: shared'), 'frontmatter 带密级')
  assert(content.includes('pulls: 47'), 'frontmatter 带字段值')
  assert(content.includes('抽卡记录'), 'frontmatter 带模板名')
  assert(content.includes('正文第一行'), '正文写进文件')
  assert(content.includes('refs:'), 'frontmatter 带旁支引用')
  assert(content.includes('社畜'), 'frontmatter 带多角色')

  assert(exists(join(gachaDir, 'attachments', 'shot.png')), '附件复制到镜像里')

  const secretDir = join(root, 'gamer', '严密')
  assert(exists(join(secretDir, '.encrypted-notice.md')), '加密分支有占位说明')
  equal(listFiles(secretDir).filter((name) => name.endsWith('.md') && name !== '.encrypted-notice.md'), [], '加密分支没有条目明文')
  const notice = readFileSync(join(secretDir, '.encrypted-notice.md'), 'utf8')
  assert(!notice.includes('机密正文'), '占位文件不含原文')
  assert(!secretEntry.title || !notice.includes(secretEntry.title), '占位文件不含标题')

  assert(exists(join(root, '社畜', '项目', listFiles(join(root, '社畜', '项目')).find((n) => n.endsWith('.md')) as string)), '另一个角色的分支也导出了')

  // ── 第二次同步：幂等 ────────────────────────────────
  const second = await syncMirror(app.repos, root, attachmentsRoot)
  equal(second.filesRemoved, 0, '重复同步不误删文件')
  equal(second.filesWritten, first.filesWritten, '重复同步写的文件数一致')

  // ── 删条目 → 同步 → 文件消失 ────────────────────────
  entries.softDelete(entry.id)
  const third = await syncMirror(app.repos, root, attachmentsRoot)
  assert(third.filesRemoved >= 1, '删掉的条目对应文件被清理')
  equal(listFiles(gachaDir).filter((name) => name.endsWith('.md')), [], '抽卡目录里不再有 md')
  assert(exists(join(secretDir, '.encrypted-notice.md')), '加密占位仍在')

  // ── 明文分支改成加密 → 明文被撤掉 ───────────────────
  branches.update(gacha.id, { securityOverride: 'encrypted' })
  const fourth = await syncMirror(app.repos, root, attachmentsRoot)
  assert(fourth.hasHidden, '两个加密分支都写占位')
  assert(exists(join(gachaDir, '.encrypted-notice.md')), '改成加密后出现占位')
  equal(listFiles(gachaDir).filter((name) => name.endsWith('.md') && name !== '.encrypted-notice.md'), [], '改成加密后明文被删除')

  // ── 条目密级高于明文分支（D51）→ 任何状态都不写明文 ──
  /* 造一块新的明文分支，往里放一条 security:'encrypted' 的条目：
   * 这正是 S23B 探针查出的真缺陷——镜像原先只看 branch.security，
   * 解锁态会把这类条目的标题和正文原样写到磁盘上。 */
  const mixed = branches.create({ roleId: work.id, name: '混合' })
  const plain = entries.create({ primaryBranchId: mixed.id, title: '可以公开', bodyMd: '公开正文', roleIds: [work.id] })
  const sealed = entries.create({ primaryBranchId: mixed.id, title: '敏感标题XYZ', bodyMd: '敏感正文XYZ', roleIds: [work.id], security: 'encrypted' })

  const mixedDir = join(root, '社畜', '混合')
  const unlocked = await syncMirror(app.repos, root, attachmentsRoot)
  assert(exists(join(mixedDir, '.encrypted-notice.md')), '密级更高的条目留占位说明')
  const mixedPlain = listFiles(mixedDir).filter((name) => name.endsWith('.md') && name !== '.encrypted-notice.md')
  equal(mixedPlain.length, 1, '同目录只有那条公开条目写成明文')
  const plainContent = readFileSync(join(mixedDir, mixedPlain[0] as string), 'utf8')
  assert(plainContent.includes('公开正文'), '公开条目照常写出正文')
  assert(!plainContent.includes(sealed.id), '公开条目的文件名/内容里没有敏感条目')
  for (const name of listFiles(mixedDir)) {
    const text = readFileSync(join(mixedDir, name), 'utf8')
    assert(!text.includes('敏感标题XYZ') && !text.includes('敏感正文XYZ'), `解锁态镜像不含敏感内容（${name}）`)
  }
  equal(unlocked.visibleEntries, 2, '计数只含可见条目：周报 + 混合分支里那条公开条目')

  // 锁上保险库：计数与文件集合必须与解锁态一致，且不能出现「未命名」空壳
  entryCrypto.setLocked(true)
  const locked = await syncMirror(app.repos, root, attachmentsRoot)
  entryCrypto.setLocked(false)
  equal(locked.visibleEntries, unlocked.visibleEntries, '锁定与解锁的可见条目数一致')
  equal(listFiles(mixedDir).sort(), [...mixedPlain, '.encrypted-notice.md'].sort(), '锁定态没有多出空壳文件')
  const mixedNotice = readFileSync(join(mixedDir, '.encrypted-notice.md'), 'utf8')
  assert(!mixedNotice.includes(plain.title) && !mixedNotice.includes(sealed.title), '占位文件不写任何条目标题')
  assert(!listFiles(mixedDir).some((name) => name.includes('未命名')), '锁定态不再产生「未命名」空文件')
  entries.softDelete(plain.id)
  entries.softDelete(sealed.id)

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S5 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S5 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
