/**
 * S9 验收：导出（Markdown / JSON / .vault）。
 *
 * 用户 2026-11-06 定的方案（A+C）：锁定状态下加密分支的内容**不导出**，
 * 但**必须写明原因**，不许静默跳过。
 *
 * D51 修订了 C 的口径：写明「不完整」，但**不写缺了几条、是哪几条**。
 * 所以下面 ② 那组断言从「有 1 条」改成了「不许出现任何数字」。
 *
 * 所以主角断言不是「三种格式都能生成」，而是：
 *   ① 锁定导出时，加密内容一个字都不能出现在任何格式里
 *   ② 但必须显式说明「这份导出不完整」——静默跳过是最糟的结果
 *   ②b 且不许写条数 / 条目 id（D51：一条和多条提示必须一样）
 *   ③ 解密成功导出后，内容完整且没有"未导出"的提示
 *   ④ `.vault` 包不依赖保险库锁状态（它自带独立密码）
 *   ⑤ `.vault` 包密码错必须报错，改一个字节也必须报错
 *   ⑥ 包里含二级密文时必须提前告知解包者
 *   ⑦ 明文导出文件必须带"不再受保护"的警告
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import { collectExport } from '../main/export/collect'
import { renderMarkdown } from '../main/export/markdown'
import { renderJson, buildExportJson, EXPORT_SCHEMA_VERSION } from '../main/export/json'
import {
  createVaultPackage,
  openVaultPackage,
  VAULT_PACKAGE_MAGIC
} from '../main/export/vault-package'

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

async function rejects(fn: () => Promise<unknown>, message: string): Promise<unknown> {
  let caught: unknown = null
  try {
    await fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
  return caught
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s9-'))
  const dbPath = join(dir, 'second-brain.db')

  let vault: Vault | null = null
  const app = openAppDatabase(dbPath, { crypto: lazyEntryCrypto(() => vault) })
  const { roles, branches, entries } = app.repos

  const role = roles.create({ name: '我自己' })
  const plainBranch = branches.create({ roleId: role.id, name: '日常' })
  const secretBranch = branches.create({
    roleId: role.id,
    name: '体检',
    securityOverride: 'encrypted'
  })

  vault = new Vault(new VaultStore(join(dir, 'vault')), app.db)
  await vault.initialize('导出测试主密码')

  /* 明文分支：两条 */
  entries.create({
    primaryBranchId: plainBranch.id,
    title: '今天吃了拉面',
    bodyMd: '很香，汤头浓',
    roleIds: [role.id],
    fields: { rating: 5 }
  })
  entries.create({
    primaryBranchId: plainBranch.id,
    title: '周末爬山',
    bodyMd: '天气好',
    roleIds: [role.id]
  })

  /* 加密分支：一条，内容是密文 */
  const secretEntry = entries.create({
    primaryBranchId: secretBranch.id,
    title: '体检报告 2026-11',
    bodyMd: '血压 118/76，血脂偏高',
    roleIds: [role.id],
    fields: { ldl: 3.8 }
  })

  const SECRET_MARKERS = ['体检报告 2026-11', '血压 118/76', '血脂偏高', '3.8']

  /* ── 1.	解锁状态下导出：内容完整 ─────────────────────── */
  {
    const bundle = collectExport({
      repos: app.repos,
      vaultLocked: false,
      scope: { kind: 'all' },
      appVersion: 'test'
    })

    equal(bundle.entries.length, 3, '解锁时导出全部 3 条')
    equal(bundle.skippedCount, 0, '解锁时没有跳过的条目')
    equal(bundle.vaultLocked, false, '解锁时 vaultLocked 为 false')

    // 加密分支那条确实在里面，且是明文
    const secret = bundle.entries.find((e) => e.id === secretEntry.id)
    assert(secret !== undefined, '加密分支的条目被导出了')
    equal(secret!.bodyMd, '血压 118/76，血脂偏高', '导出的是明文而不是密文')
    equal(secret!.fields.ldl, 3.8, '字段类型正确')

    const md = renderMarkdown(bundle)
    const json = renderJson(bundle)

    // ⑦ 明文导出必须带警告
    assert(/不再受保险库保护|不再受保护/.test(md), '⑦ Markdown 必须带「不再受保护」警告')
    assert(/明文/.test(md), '⑦ 警告里要写明这是明文')

    // 三种格式都含内容
    for (const marker of SECRET_MARKERS) {
      assert(md.includes(marker), `解锁导出：Markdown 含「${marker}」`)
      assert(json.includes(marker), `解锁导出：JSON 含「${marker}」`)
    }

    // 不完整提示不该出现
    assert(!/不完整/.test(md), '解锁导出：不该出现「不完整」提示')
    assert(!/未导出/.test(md), '解锁导出：不该出现「未导出」提示')

    const parsed = JSON.parse(json) as ReturnType<typeof buildExportJson>
    equal(parsed.complete, true, '解锁导出：JSON complete = true')
    equal(parsed.counts.entries, 3, 'JSON counts.entries = 3')
    equal(parsed.counts.hasSkipped, false, '解锁导出：JSON counts.hasSkipped = false')
  }

  /* ── 2.	① 锁定状态下导出：加密内容一个字都不能出现 ───── */
  {
    vault!.lock()

    const bundle = collectExport({
      repos: app.repos,
      vaultLocked: true,
      scope: { kind: 'all' },
      appVersion: 'test'
    })

    equal(bundle.entries.length, 2, '① 锁定导出只剩明文分支的 2 条')
    equal(bundle.vaultLocked, true, '① vaultLocked = true')

    const md = renderMarkdown(bundle)
    const json = renderJson(bundle)

    /* ① 头号断言：加密内容不能出现在任何格式里 */
    for (const marker of SECRET_MARKERS) {
      assert(!md.includes(marker), `① 锁定导出：Markdown 里不得出现「${marker}」`)
      assert(!json.includes(marker), `① 锁定导出：JSON 里不得出现「${marker}」`)
    }
    // 也不能出现密文前缀（那是方案 B，用户否决了）
    assert(!md.includes('sbenc:v1:'), '① 锁定导出：不得导出密文原文')
    assert(!json.includes('sbenc:v1:'), '① 锁定导出：JSON 也不得导出密文原文')

    /* ② 但必须显式说明这次导出不完整 */
    assert(/不完整/.test(md), '② Markdown 顶部必须有「不完整」警告')
    assert(/锁定/.test(md), '② 要说明原因可能是锁定')
    assert(/解锁后重新导出/.test(md), '② 要告诉用户下一步怎么做')

    /* ②b D51：缺口提示里不许出现任何条数、也不许出现被跳过条目的 id。
     * 只挑出「说缺口」的那几行来查数字——文件头和条目正文本来就有日期、
     * 评分之类的数字，那些不是敏感数量。 */
    const gapLines = md
      .split('\n')
      .filter((line) => /不完整|没有导出|未导出|解锁后重新导出|不是空的/.test(line))
    assert(gapLines.length > 0, '②b 必须找得到缺口提示行')
    for (const line of gapLines) {
      assert(!/\d/.test(line), `②b 缺口提示里不许出现数字：${line.trim()}`)
      assert(!line.includes(secretEntry.id), '②b 缺口提示里不许出现被跳过条目的 id')
    }
    /* 顶部声明里连「未导出」的逐条清单都不能有 */
    const headerBlock = md.split('## 角色：')[0] ?? ''
    assert(!headerBlock.includes(secretEntry.id), '②b 文件头不许出现被跳过条目的 id')

    // 受影响的分支位置也要有标记，不能只在顶部说一次
    const branchSection = md.split('### 体检')[1] ?? ''
    assert(/未导出/.test(branchSection), '② 加密分支自己的段落里也要说明未导出')

    const parsed = JSON.parse(json) as ReturnType<typeof buildExportJson>
    equal(parsed.complete, false, '② JSON complete = false（程序能据此判断）')
    equal(parsed.counts.hasSkipped, true, '② JSON counts.hasSkipped = true（只有布尔，没有条数）')
    assert(!('skipped' in parsed), '② JSON 不再有 skipped 数组（逐条记录会泄漏规模）')
    assert(!('skippedLocked' in parsed.counts), '② JSON 不再有 counts.skippedLocked')
    assert(!('skippedUnreadable' in parsed.counts), '② JSON 不再有 counts.skippedUnreadable')
    assert(!/"skippedCount"/.test(json), '② JSON 任何层级都不许出现 skippedCount')
    assert(!json.includes(secretEntry.id), '② JSON 里不许出现被跳过条目的 id')

    /* ① 最后才查内部计数：它是 `.vault` 包摘要的例外值，
     * 放在对外断言之后，才能让"表面静默"的变异红在表面断言上，而不是红在这里。 */
    equal(bundle.skippedCount, 1, '① 主进程内部仍数得出 1 条被跳过（.vault 例外用）')
  }

  /* ── 3.	④ `.vault` 包不依赖保险库锁状态 ────────────────
   * 包用的是**自己的密码**，不是 masterKey。
   * 所以即便库里锁着，只要导出时内容已经拿到（调用方解锁过一次），
   * 包就能用独立密码在**任何机器**上打开——这是它作为搬家格式的意义。
   *
   * 这里不能把 vaultLocked 谎报成 false：那样测的是「参数有没有生效」，
   * 而不是「包真的不依赖 masterKey」。先解锁、导出、再锁上，才是真场景。
   */
  {
    await vault!.unlock('导出测试主密码')

    const bundle = collectExport({
      repos: app.repos,
      vaultLocked: false,
      scope: { kind: 'all' },
      appVersion: 'test'
    })

    // 打包完成后立刻锁上：证明解包不需要 masterKey
    vault!.lock()

    const pkg = await createVaultPackage({ password: '包密码 2026', bundle })
    assert(pkg.startsWith(VAULT_PACKAGE_MAGIC), '④ 包以 magic 开头')

    // 明文内容不该出现在包里
    assert(!pkg.includes('体检报告'), '④ 包外不得出现明文标题')
    assert(!pkg.includes('血压'), '④ 包外不得出现明文正文')
    assert(!pkg.includes('今天吃了拉面'), '④ 包外不得出现任何明文')

    // 用正确密码解开。
    // 包成显式断言：如果包根本没加密，这里会抛而不是返回——
    // 直接 await 的话测试会以异常结束，变异脚本就看不到「哪条性质被破坏」。
    let restored: Awaited<ReturnType<typeof openVaultPackage>> | null = null
    try {
      restored = await openVaultPackage(pkg, '包密码 2026')
    } catch (err) {
      assert(
        false,
        `④ 用正确密码必须能解开包（实际失败：${err instanceof Error ? err.message : String(err)}）`
      )
    }
    equal(restored!.readme.counts.entries, 3, '④ 解出的包含 3 条')
    equal(restored!.data.complete, true, '④ 包内数据完整')

    // 包的「能解开」本身就是加密有效的证明：没加密时 getAuthTag/final 会失败或解不开
    const title = restored!.data.entries.find((e) => e.id === secretEntry.id)?.title
    equal(title, '体检报告 2026-11', '④ 解包后能拿到明文标题')

    // ⑥ 包里含加密分支的条目 → 必须提前告知
    assert(
      restored!.readme.containsDoubleEncryptedEntries === false,
      '⑥ 这里导出时已解锁，内容不再是二级密文，标志应为 false'
    )
    equal(restored!.readme.encryptedBranchCount, 1, '⑥ 记录了加密分支数量')
  }

  /* ── 4.	⑤ 包密码错必须报错，改一个字节也必须报错 ────── */
  {
    /* 第 3 段结束时把库锁上了，这里必须重新解锁才能拿到完整内容。
     * 不重解锁的话只有 2 条，断言会在一个与本节无关的地方失败。 */
    await vault!.unlock('导出测试主密码')

    const bundle = collectExport({
      repos: app.repos,
      vaultLocked: false,
      scope: { kind: 'all' },
      appVersion: 'test'
    })
    const pkg = await createVaultPackage({ password: '正确的包密码', bundle })

    const bad = await rejects(() => openVaultPackage(pkg, '错误的包密码'), '⑤ 错密码必须报错')
    assert(
      /密码/.test(String((bad as Error).message)),
      `⑤ 报错要提到密码：${(bad as Error).message}`
    )

    // 改密文区任意一个字节
    const lines = pkg.trim().split('\n')
    const raw = Buffer.from(lines[1]!, 'base64')
    raw[raw.length - 1] ^= 0x01
    const tampered = `${lines[0]}\n${raw.toString('base64')}\n`
    const t = await rejects(() => openVaultPackage(tampered, '正确的包密码'), '⑤ 改一个字节必须报错')
    assert(
      /密码|损坏|截断/.test(String((t as Error).message)),
      `⑤ 篡改后要给出可读原因：${(t as Error).message}`
    )

    // 文件头不对
    const wrongMagic = pkg.replace(VAULT_PACKAGE_MAGIC, 'sbvault:9')
    const m = await rejects(() => openVaultPackage(wrongMagic, '正确的包密码'), '⑤ 文件头不对必须报错')
    assert(/不是 Second Brain/.test(String((m as Error).message)), '⑤ 文件头错要说清是选错了文件')

    // 截断
    const truncated = `${lines[0]}\n${raw.subarray(0, 20).toString('base64')}\n`
    const tr = await rejects(() => openVaultPackage(truncated, '正确的包密码'), '⑤ 截断必须报错')
    assert(/不完整|截断/.test(String((tr as Error).message)), '⑤ 截断要说明文件不完整')

    // 同一个 bundle 生成两次，密文必须不同（salt/iv 随机）
    const pkg2 = await createVaultPackage({ password: '正确的包密码', bundle })
    assert(pkg2 !== pkg, '⑤ 同样内容两次打包，密文必须不同（salt + iv）')
    const r2 = await openVaultPackage(pkg2, '正确的包密码')
    equal(r2.readme.counts.entries, 3, '⑤ 第二次的包同样能解开')
  }

  /* ── 5.	导出范围筛选 ────────────────────────────────── */
  {
    await vault!.unlock('导出测试主密码')

    const byRole = collectExport({
      repos: app.repos,
      vaultLocked: false,
      scope: { kind: 'role', roleId: role.id },
      appVersion: 'test'
    })
    equal(byRole.entries.length, 3, '按角色导出：该角色全部 3 条')
    assert(/角色：我自己/.test(byRole.scopeLabel), '范围描述写进文件头')

    const bySecurity = collectExport({
      repos: app.repos,
      vaultLocked: false,
      scope: { kind: 'minSecurity', level: 'encrypted' },
      appVersion: 'test'
    })
    equal(bySecurity.entries.length, 1, '按密级导出：只有加密分支那 1 条')
    equal(bySecurity.entries[0]!.id, secretEntry.id, '按密级导出的是正确的那条')

    const byBranch = collectExport({
      repos: app.repos,
      vaultLocked: false,
      scope: { kind: 'branch', branchId: plainBranch.id },
      appVersion: 'test'
    })
    equal(byBranch.entries.length, 2, '按分支导出：日常分支 2 条')
  }

  /* ── 6.	JSON schema 版本 ──────────────────────────────── */
  {
    const bundle = collectExport({
      repos: app.repos,
      vaultLocked: false,
      scope: { kind: 'all' },
      appVersion: 'test'
    })
    const parsed = JSON.parse(renderJson(bundle)) as ReturnType<typeof buildExportJson>
    equal(parsed.schemaVersion, EXPORT_SCHEMA_VERSION, 'JSON 带 schema 版本')
    assert(parsed.generator.app === 'second-brain', 'JSON 带生成器标识')
    assert(typeof parsed.exportedAt === 'number', 'JSON 带导出时刻')
    // schema 版本必须是个正整数，将来读的一方依赖它
    assert(Number.isInteger(parsed.schemaVersion) && parsed.schemaVersion > 0, 'schema 版本是正整数')
  }

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S9 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S9 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
