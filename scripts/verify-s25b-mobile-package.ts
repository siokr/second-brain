/**
 * S25B 手机只读包验收（数据层 + HTML 生成）。
 *
 * 纯 Node、隔离临时库；不联网。验的是：
 * - 手机只读包永远只含 public / shared 的可见条目（加密 / 严密 / 软删 / 读不出来的都不在）
 * - 锁定 / 解锁不影响它（它不是解锁态导出）
 * - hasHidden 只是布尔，不报数量（D51）
 * - 产出的 HTML 自包含：没有外部 URL / link / src / fetch，脚本语法可解析
 * - 数据段 JSON 往返一致，正文里的 `</script>` 不能破出脚本标签
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { Vault } from '../main/crypto/vault'
import { VaultStore } from '../main/crypto/store'
import { lazyEntryCrypto } from '../main/vault/entry-crypto'
import {
  buildPhoneBundle,
  phoneFieldText,
  PHONE_BUNDLE_VERSION,
  type PhoneBundle
} from '../main/mobile/phone-bundle'
import { renderPhonePackage } from '../main/mobile/phone-page'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}
function equal(actual: unknown, expected: unknown, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

const DATA_TAG = '<script type="application/json" id="phone-data">'

function dataOf(html: string): string {
  const start = html.indexOf(DATA_TAG)
  assert(start >= 0, 'HTML 里有手机只读数据段')
  const end = html.indexOf('</script>', start)
  assert(end > start, '数据段有闭合标签')
  return html.slice(start + DATA_TAG.length, end)
}

function scriptOf(html: string): string {
  const start = html.lastIndexOf('<script>')
  const end = html.indexOf('</script>', start)
  assert(start >= 0 && end > start, 'HTML 里有内联渲染脚本')
  return html.slice(start + '<script>'.length, end)
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s25b-'))
  const password = 'S25B 测试主密码'
  let vault: Vault | null = null
  const app = openAppDatabase(join(dir, 'second-brain.db'), { crypto: lazyEntryCrypto(() => vault) })
  const repos = app.repos
  const db = app.db

  try {
    const vaultInstance = new Vault(new VaultStore(join(dir, 'vault')), db)
    vault = vaultInstance
    await vaultInstance.initialize(password)

    equal(PHONE_BUNDLE_VERSION, 1, '手机只读包数据格式版本为 1')

    /* ── 1. 演示库：公开 / 共享 / 加密 / 严密 / 软删 / 存量敏感明文 ── */
    const role = repos.roles.create({ name: '我自己' })
    const work = repos.roles.create({ name: '工作' })
    const plain = repos.branches.create({ roleId: role.id, name: '日常' })
    const child = repos.branches.create({ roleId: role.id, parentId: plain.id, name: '日常子分支' })
    const shared = repos.branches.create({ roleId: role.id, name: '可共享', securityOverride: 'shared' })
    const enc = repos.branches.create({ roleId: role.id, name: '体检', securityOverride: 'encrypted' })
    const strict = repos.branches.create({ roleId: work.id, name: '秘密', securityOverride: 'strict' })
    const project = repos.branches.create({ roleId: work.id, name: '项目' })
    repos.branches.create({ roleId: work.id, name: '空分支' })

    const tpl = repos.templates.create({
      name: '体检记录',
      fields: [
        { key: 'weight', type: 'number', label: '体重' },
        { key: 'date', type: 'date' },
        { key: 'ok', type: 'boolean', label: '正常' },
        { key: 'memo', type: 'text', label: '备注' }
      ]
    })

    const p1 = repos.entries.create({
      primaryBranchId: plain.id, title: '今天抽卡运气很差', bodyMd: '十连歪了三次', roleIds: [role.id], fields: { game: '抽卡', mood: '低落' }
    })
    const p2 = repos.entries.create({
      primaryBranchId: plain.id, title: '周末去公园散步', bodyMd: '天气很好', roleIds: [role.id], fields: { weather: '晴' }
    })
    const pChild = repos.entries.create({ primaryBranchId: child.id, title: '公园里的猫', bodyMd: '晒太阳', roleIds: [role.id] })
    const s1 = repos.entries.create({
      primaryBranchId: shared.id, title: '做了一道番茄炒蛋当晚饭', bodyMd: '很好吃', roleIds: [role.id], fields: { dish: '番茄炒蛋' }
    })
    const t1 = repos.entries.create({
      primaryBranchId: plain.id, title: '体检记录模板条目', bodyMd: '模板字段示例', roleIds: [role.id], templateId: tpl.id,
      fields: { weight: 62, date: '2026-12-01', ok: true, memo: '' }
    })
    const w1 = repos.entries.create({ primaryBranchId: project.id, title: '项目上线清单', bodyMd: '上线前检查', roleIds: [work.id] })
    const gone = repos.entries.create({ primaryBranchId: plain.id, title: '待删除条目', bodyMd: '很快删掉', roleIds: [role.id] })
    repos.entries.softDelete(gone.id)

    const enc1 = repos.entries.create({
      primaryBranchId: enc.id, title: '体检报告', bodyMd: 'S25B-ENC-MARKER 血压', roleIds: [role.id], fields: { note: 'S25B-ENC-FIELD' }
    })
    const strict1 = repos.entries.create({ primaryBranchId: strict.id, title: '秘密日记', bodyMd: 'S25B-STRICT-MARKER', roleIds: [work.id] })
    /* 存量未迁移的敏感明文：security=encrypted 但内容还是明文，落在公开分支里 */
    const legacyId = 's25b-legacy-plaintext'
    db.prepare(
      `INSERT INTO entry (id, primary_branch_id, title, body_md, template_id, fields, security, created_at, updated_at)
       VALUES (:id, :branchId, :title, :bodyMd, NULL, '{}', 'encrypted', :ts, :ts)`
    ).run({ id: legacyId, branchId: plain.id, title: '体检旧明文', bodyMd: '尚未迁移的敏感明文 S25B-LEGACY-MARKER', ts: 12000 })

    const markers = ['S25B-ENC-MARKER', 'S25B-ENC-FIELD', 'S25B-STRICT-MARKER', 'S25B-LEGACY-MARKER']
    const entryCount = (): number => Number(db.prepare('SELECT COUNT(*) AS n FROM entry').get<{ n: number }>()?.n ?? 0)

    /* ── 2. 可见集：只有 public / shared ── */
    const before = entryCount()
    const bundle = buildPhoneBundle({ repos, appVersion: '0.1.0' })
    equal(entryCount(), before, 'buildPhoneBundle 不写库')

    equal(bundle.v, PHONE_BUNDLE_VERSION, 'bundle.v 取版本常量')
    assert(typeof bundle.at === 'number' && bundle.at > 0, 'bundle.at 是生成时刻')
    equal(bundle.appVersion, '0.1.0', 'bundle.appVersion 原样带出')
    equal(
      bundle.entries.map((entry) => entry.id).sort(),
      [p1.id, p2.id, pChild.id, s1.id, t1.id, w1.id].sort(),
      '手机只读包只含 public / shared 可见条目（加密、严密、软删、存量敏感明文都不在）'
    )
    for (const excluded of [gone.id, enc1.id, strict1.id, legacyId]) {
      assert(!bundle.entries.some((entry) => entry.id === excluded), `不可见条目 ${excluded} 不在手机只读包里`)
    }
    const raw = JSON.stringify(bundle)
    for (const marker of markers) assert(!raw.includes(marker), `手机只读包不出现敏感标记 ${marker}`)
    equal(bundle.hasHidden, true, 'hasHidden 为布尔 true（有内容因密级没放进来）')
    equal(raw.match(/"(hidden|skipped|locked|encrypted)\w*":\s*\d+/g) ?? [], [], '手机只读包里没有隐藏数量的数字字段')

    /* ── 3. 分支与字段 ── */
    equal(
      bundle.branches.map((branch) => branch.id).sort(),
      [plain.id, child.id, shared.id, project.id].sort(),
      '分支只列「有可读条目」的（空分支与敏感分支不进手机只读包）'
    )
    assert(bundle.branches.every((branch) => branch.entryCount > 0), '列出的分支都有至少 1 条可读条目')
    equal(
      bundle.branches.find((branch) => branch.id === plain.id),
      { id: plain.id, roleName: '我自己', path: '我自己 / 日常', entryCount: 3 },
      '公开分支路径、角色与条数'
    )
    equal(bundle.branches.find((branch) => branch.id === child.id)?.path, '我自己 / 日常 / 日常子分支', '子分支路径含父级')
    equal(bundle.branches.find((branch) => branch.id === shared.id)?.roleName, '我自己', '共享分支带角色名')

    equal(
      bundle.entries.find((entry) => entry.id === t1.id)?.fields,
      [
        { label: '体重', value: '62' },
        { label: 'date', value: '2026-12-01' },
        { label: '正常', value: '是' }
      ],
      '模板字段：有 label 用 label、没有用 key；空串不显示；布尔说人话'
    )
    equal(
      bundle.entries.find((entry) => entry.id === p1.id)?.fields,
      [{ label: 'game', value: '抽卡' }, { label: 'mood', value: '低落' }],
      '无模板条目的字段用 key'
    )
    equal(phoneFieldText(null), null, 'phoneFieldText: null 不显示')
    equal(phoneFieldText('  '), null, 'phoneFieldText: 空白不显示')
    equal(phoneFieldText(false), '否', 'phoneFieldText: false → 否')
    equal(phoneFieldText(0), '0', 'phoneFieldText: 0 是有效值')
    equal(phoneFieldText('文本'), '文本', 'phoneFieldText: 文本原样')

    /* ── 4. 锁定 / 解锁不影响手机只读包（它不是解锁态导出） ── */
    const unlocked = buildPhoneBundle({ repos, appVersion: '0.1.0' })
    vaultInstance.lock()
    const locked = buildPhoneBundle({ repos, appVersion: '0.1.0' })
    equal({ ...locked, at: 0 }, { ...unlocked, at: 0 }, '解锁态与锁定态生成的手机只读包一致')

    /* ── 5. HTML 自包含 / 离线 / 无写入入口 ── */
    const html = renderPhonePackage(unlocked)
    assert(html.startsWith('<!doctype html>'), 'HTML 以 doctype 开头')
    assert(html.includes('<meta name="viewport" content="width=device-width, initial-scale=1">'), '有手机视口 meta')
    assert(html.includes('<meta name="color-scheme" content="light dark">'), '声明明暗配色')
    assert(html.includes('<div id="app" data-test="phone-app"></div>'), '有挂载点')
    assert(html.includes('id="phone-data"'), '有内联数据段')
    assert(html.includes('手机只读'), '标题写明手机只读')

    equal(html.includes('http://') || html.includes('https://'), false, 'HTML 里没有任何外部 URL（离线可用）')
    equal(/<link\b/i.test(html), false, '没有 <link> 外部资源')
    equal(/\bsrc\s*=/.test(html), false, '没有 src= 外部资源')
    equal(html.includes('fetch('), false, '渲染脚本不发 fetch')
    equal(html.includes('XMLHttpRequest'), false, '渲染脚本不用 XMLHttpRequest')
    equal(/method\s*=\s*["']post/i.test(html), false, '没有任何 POST 表单（只读，无写入入口）')

    const script = scriptOf(html)
    assert(script.length > 2000, '内联渲染脚本非空')
    let syntaxOk = true
    try {
      new Function(script)
    } catch {
      syntaxOk = false
    }
    assert(syntaxOk, '内联渲染脚本语法可解析')

    equal(JSON.parse(dataOf(html)), unlocked, 'HTML 数据段 JSON 往返与 bundle 完全一致')
    /* 密级提示是渲染脚本按 hasHidden 画出来的（脚本源码里当然有那句话的字面量），
     * 这里只能验数据段；画不画得出来由真实 Electron 的手机视口验收覆盖。 */
    assert(dataOf(html).includes('"hasHidden":true'), '有隐藏内容时数据段 hasHidden 为 true')
    equal(
      JSON.parse(dataOf(renderPhonePackage({ ...unlocked, hasHidden: false }))).hasHidden,
      false,
      '没有隐藏内容时数据段 hasHidden 为 false'
    )

    /* 数据段不泄漏敏感标记 */
    for (const marker of markers) assert(!html.includes(marker), `HTML 不出现敏感标记 ${marker}`)

    /* ── 6. 正文里的 </script> 不能破出数据段 ── */
    const nasty: PhoneBundle = {
      v: 1,
      at: 1700000000000,
      appVersion: '0.1.0',
      hasHidden: false,
      branches: [{ id: 'b1', roleName: '角色', path: '角色 / 分支', entryCount: 1 }],
      entries: [
        {
          id: 'e1',
          branchId: 'b1',
          title: '</script><img src=x onerror="alert(1)">',
          bodyMd: '正文 <script>alert(2)</script> 与 & 符号',
          fields: [{ label: 'a&b', value: '<b>粗</b>' }],
          createdAt: 1,
          updatedAt: 2
        }
      ]
    }
    const nastyHtml = renderPhonePackage(nasty)
    equal(nastyHtml.includes('</script><img'), false, '正文里的 </script> 不会原样出现在 HTML 里')
    assert(nastyHtml.includes('\\u003c/script\\u003e'), '尖括号被转成 \\u003c / \\u003e 转义')
    equal(JSON.parse(dataOf(nastyHtml)), nasty, '转义后 JSON 仍能原样解析回来')

    const nastyScript = scriptOf(nastyHtml)
    let nastyOk = true
    try {
      new Function(nastyScript)
    } catch {
      nastyOk = false
    }
    assert(nastyOk, '转义后内联脚本仍可解析')

    // 真实仓储，同时间戳跨页，既超过单分支旧上限也超过全局旧上限。
    const largeBranch = repos.branches.create({ roleId: role.id, name: '分页测试' })
    const insert = db.prepare(`INSERT INTO entry (id,primary_branch_id,title,created_at,updated_at)
      VALUES (:id,:branch,'演示',1234,1234)`)
    db.transaction(() => {
      for (let n = 0; n < 5001; n++) insert.run({ id: 'demo-' + n, branch: largeBranch.id })
    })
    let unsafeReads = 0
    const observed = { ...repos, entries: { ...repos.entries,
      listByBranch(id: string, options?: Parameters<typeof repos.entries.listByBranch>[1]) {
        if (id === enc.id || id === strict.id || !options?.visibleOnly) unsafeReads++
        return repos.entries.listByBranch(id, options)
      }
    } }
    const large = buildPhoneBundle({ repos: observed, appVersion: 'demo' })
    const ids = large.entries.filter((e) => e.branchId === largeBranch.id).map((e) => e.id)
    equal([ids.length, new Set(ids).size, large.entries.length], [5001, 5001, 5007], '大分支和全库不截断、不重复')
    equal(unsafeReads, 0, '手机快照不读取敏感分支正文，公开分支先过滤再取内容')

    /* ── 7. 体积：演示库（6 条可见条目）的只读包 ── */
    const bytes = Buffer.byteLength(html, 'utf8')
    assert(bytes > 5000 && bytes < 400000, `手机只读包体积合理（${bytes} B）`)
    console.log(`   演示库手机只读包：${unlocked.entries.length} 条 / ${bytes} B`)

    console.log(`\n✅ S25B 手机只读包验收通过：${checks} 项断言`)
  } finally {
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error('\n❌ S25B 手机只读包验收失败：')
  console.error(error instanceof Error ? error.stack : error)
  process.exitCode = 1
})
