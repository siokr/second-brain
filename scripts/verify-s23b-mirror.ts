/**
 * S23B 只读镜像的锁定投影验收（D51）。
 *
 * 钉死两件事：
 * 1. 明文分支里密级更高的条目（`entry.security` 高于 `branch.security`）**任何状态都不写明文**，
 *    只在所属目录留占位；锁定态也不能写出一堆「日期-未命名.md」空壳。
 * 2. 可见计数（`visibleEntries`）锁定与解锁一致；锁定状态一变，`mirror:status` 那层
 *    不能继续返回锁着时算出的旧结果。
 *
 * 不碰真实库：库、镜像、附件全在临时目录里。
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { configureMirror, mirrorStatusResult, syncNow } from '../main/mirror/scheduler'
import { syncMirror } from '../main/mirror/sync'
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

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

/** 目录里所有文件的全文（只看这一层），用来做「磁盘上根本没有这段明文」的搜索 */
function dirText(dir: string): string {
  return listFiles(dir).map((name) => readFileSync(join(dir, name), 'utf8')).join('\n')
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s23b-mirror-'))
  const root = join(dir, '镜像')
  const attachmentsRoot = join(dir, 'attachments')
  const entryCrypto = createTestEntryCrypto()
  const app = openAppDatabase(join(dir, 'verify.db'), { crypto: entryCrypto })
  const { roles, branches, entries } = app.repos

  try {
    const work = roles.create({ name: '社畜' })
    /* 全公开分支：对照用，不能被误判成「有占位」 */
    const openBranch = branches.create({ roleId: work.id, name: '公开' })
    /* 明文分支，但里面放一条密级更高的条目——S23B 探针查出的真缺陷位置 */
    const mixed = branches.create({ roleId: work.id, name: '混合' })
    /* 整条分支加密：走分支级占位，行为不能退步 */
    const secret = branches.create({ roleId: work.id, name: '严密', securityOverride: 'encrypted' })

    entries.create({ primaryBranchId: openBranch.id, title: '周报', bodyMd: '本周做了什么', roleIds: [work.id] })
    entries.create({ primaryBranchId: mixed.id, title: '可以公开', bodyMd: '公开正文', roleIds: [work.id] })
    const sealed = entries.create({
      primaryBranchId: mixed.id,
      title: '敏感标题XYZ',
      bodyMd: '敏感正文XYZ',
      roleIds: [work.id],
      security: 'encrypted'
    })
    entries.create({ primaryBranchId: secret.id, title: '分支级机密', bodyMd: '分支级正文', roleIds: [work.id] })

    /* 密级是 shared 但内容读不出来（密文被挪到别的条目下 / 半迁移的旧数据）。
     * hydrate 对这种情况也返回 locked（见 entries.ts 的 hydrate 注释），
     * 镜像必须同样跳过——否则会写出一个「日期-未命名.md」空壳，正文为空。 */
    const broken = branches.create({ roleId: work.id, name: '损坏' })
    const brokenEntry = entries.create({ primaryBranchId: broken.id, title: '读不出来', bodyMd: '正文', roleIds: [work.id] })
    const movedCipher = entryCrypto.seal(openBranch.id, brokenEntry.id, 'title', '挪过来的密文')
    app.db.prepare('UPDATE entry SET title = :title WHERE id = :id').run({ title: movedCipher, id: brokenEntry.id })

    const openDir = join(root, '社畜', '公开')
    const mixedDir = join(root, '社畜', '混合')
    const secretDir = join(root, '社畜', '严密')
    const brokenDir = join(root, '社畜', '损坏')
    const mixedPlain = (): string[] => listFiles(mixedDir).filter((name) => name.endsWith('.md') && name !== '.encrypted-notice.md')

    /** 一次同步 + 该状态下「磁盘无明文、无未命名空壳」的实测 */
    const syncAndInspect = async (state: string): Promise<void> => {
      await syncMirror(app.repos, root, attachmentsRoot)
      const text = dirText(mixedDir)
      assert(!text.includes('敏感标题XYZ'), `${state}：镜像里没有敏感标题`)
      assert(!text.includes('敏感正文XYZ'), `${state}：镜像里没有敏感正文`)
      assert(!listFiles(mixedDir).some((name) => name.includes('未命名')), `${state}：没有「未命名」空壳文件`)
      assert(!dirText(brokenDir).includes('读不出来'), `${state}：内容读不出来的条目也不写明文`)
      assert(!listFiles(brokenDir).some((name) => name.includes('未命名')), `${state}：读不出来的条目不留空壳文件`)
      equal(listFiles(brokenDir), ['.encrypted-notice.md'], `${state}：读不出来的条目只留占位`)
    }

    // ── 解锁态 ─────────────────────────────────────────
    await syncAndInspect('解锁')
    const unlocked = await syncMirror(app.repos, root, attachmentsRoot)
    const unlockedFiles = listFiles(mixedDir)
    equal(unlockedFiles, [mixedPlain()[0] as string, '.encrypted-notice.md'].sort(), '混合目录 = 1 个明文 + 1 个占位')
    equal(mixedPlain().length, 1, '同目录只有公开条目写成明文')
    const plainFile = mixedPlain()[0] as string
    assert(readFileSync(join(mixedDir, plainFile), 'utf8').includes('公开正文'), '公开条目照常导出正文')
    equal(unlocked.visibleEntries, 2, '解锁态只计可见条目（周报 + 可以公开）')
    assert(unlocked.hasHidden, '解锁态也标记「有占位」')
    const openFiles = listFiles(openDir)
    equal(openFiles.length, 1, '全公开分支导出一个文件')
    assert(/^\d{4}-\d{2}-\d{2}-周报\.md$/.test(openFiles[0] as string), '文件名是「日期-标题」')
    assert(!listFiles(openDir).includes('.encrypted-notice.md'), '全公开分支不写占位')
    equal(listFiles(secretDir).filter((name) => name.endsWith('.md')), ['.encrypted-notice.md'], '加密分支只有占位')

    // ── 锁定态：文件集合与计数都必须与解锁一致 ──────────
    entryCrypto.setLocked(true)
    await syncAndInspect('锁定')
    const locked = await syncMirror(app.repos, root, attachmentsRoot)
    entryCrypto.setLocked(false)
    equal(listFiles(mixedDir), unlockedFiles, '锁定与解锁的镜像文件集合一致')
    equal(locked.visibleEntries, unlocked.visibleEntries, '锁定与解锁的可见条目数一致')
    assert(locked.hasHidden, '锁定态标记「有占位」')

    // ── 逐个删掉占位来源：三处分别置位，都清空才回到 false ──
    entries.softDelete(sealed.id)
    const afterDelete = await syncMirror(app.repos, root, attachmentsRoot)
    equal(listFiles(mixedDir), [plainFile], '删掉敏感条目后该目录的占位文件被清理')
    equal(afterDelete.visibleEntries, 2, '删掉敏感条目不影响可见计数')
    assert(readFileSync(join(mixedDir, plainFile), 'utf8').includes('公开正文'), '公开条目仍在镜像里')
    /* 分支级占位还在（严密分支没删），所以 hasHidden 仍为 true；
     * 一处一处清掉才会回到 false——证明 hasHidden 是三个来源分别置位的，不是常量。 */
    assert(afterDelete.hasHidden, '严密分支还在，仍标记有占位')
    for (const row of entries.listByBranch(secret.id, { limit: 10 })) entries.softDelete(row.id)
    branches.softDelete(secret.id)
    const afterSecretGone = await syncMirror(app.repos, root, attachmentsRoot)
    assert(afterSecretGone.hasHidden, '损坏分支还在，仍标记有占位')
    equal(listFiles(secretDir), [], '加密分支的占位文件被清理')

    /* 最后一块也清掉：hasHidden 才回到 false——证明它是三个来源分别置位的，不是常量 */
    entries.softDelete(brokenEntry.id)
    branches.softDelete(broken.id)
    const allClear = await syncMirror(app.repos, root, attachmentsRoot)
    assert(!allClear.hasHidden, '没有敏感分支也没有敏感条目后不再标记占位')
    equal(listFiles(brokenDir), [], '损坏分支的占位文件被清理')
    equal(allClear.visibleEntries, 2, '清理后可见计数不变')

    // ── 调度层：锁定状态变了不能返回旧结果 ──────────────
    let lockedNow = false
    const secondRoot = join(dir, '镜像2')
    configureMirror({
      getRepos: () => app.repos,
      attachmentsRoot,
      getRoot: async () => secondRoot,
      isLocked: () => lockedNow
    })
    const first = await syncNow()
    assert(Boolean(first), '调度层同步成功')
    equal(await mirrorStatusResult(() => lockedNow), first, '锁定状态没变时复用上次结果')

    lockedNow = true
    const afterLock = await mirrorStatusResult(() => lockedNow)
    assert(afterLock !== first, '锁定状态变了以后重算，不返回旧结果')
    equal(afterLock?.visibleEntries, first?.visibleEntries, '重算后的可见计数与锁定前一致')

    lockedNow = false
    const afterUnlock = await mirrorStatusResult(() => lockedNow)
    assert(afterUnlock !== afterLock, '解锁后同样重算')
    equal(afterUnlock?.visibleEntries, first?.visibleEntries, '解锁后计数仍一致')

    console.log(`\n✅ S23B 镜像锁定投影验收通过：${checks} 项断言`)
  } finally {
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('\n❌ S23B 镜像锁定投影验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
