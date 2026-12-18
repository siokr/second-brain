'use strict'
/*
 * S25B 手机只读包界面验收：隔离演示库 + 生成 phone.html / phone-nohidden.html。
 *
 * 全部在 withElectronFixture 的 mkdtemp workspace 里，不碰真实 记忆库/ 或真实 userData。
 * 期望值见 PUBLIC_ENTRIES / SECRET_MARKERS（人工核对表，不从被测输出反推）。
 *
 * 7 条公开条目：3 个分支（日常 4 / 心情 1 / 项目 2），其中
 * - e4 的标题正文带 <b> / <img onerror> / </script> 字样，用来验「只当文字显示」
 * - e6 用模板字段（阶段 / 负责人），负责人 王小明 只在字段里，用来验「命中：字段」
 * 另加 1 条加密分支条目与 1 条敏感明文遗留：都不许出现在手机只读包里。
 */
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const PUBLIC_ENTRIES = [
  {
    key: 'e1', branch: '日常', title: '周末去公园散步',
    bodyMd: '天气很好，沿着湖边走了两圈。\n\n- 带了面包\n- 看到了鸭子',
    fields: {}, day: [12, 1]
  },
  {
    key: 'e2', branch: '日常', title: '今天抽卡运气很差',
    bodyMd: '十连歪了三次，攒了好久的石头全没了。', fields: { pulls: 120 }, day: [12, 2]
  },
  {
    key: 'e3', branch: '日常', title: '做了一道番茄炒蛋当晚饭',
    bodyMd: '先把番茄炒出汁，再倒入鸡蛋，拌饭吃特别香。', fields: {}, day: [12, 3]
  },
  {
    key: 'e4', branch: '日常', title: '带标签的条目 <b>粗</b> & 符号',
    bodyMd: '这里有 <img src=x onerror="alert(1)"> 和 </script> 字样，只应当文字显示。',
    fields: {}, day: [12, 4]
  },
  {
    key: 'e5', branch: '心情', title: '雨天里的咖啡店',
    bodyMd: '下雨的午后窝在窗边喝拿铁，看了一本小说。', fields: {}, day: [12, 5]
  },
  {
    key: 'e6', branch: '项目', title: '项目上线清单',
    bodyMd: '上线前检查数据库备份与回滚脚本。', fields: { stage: '上线前', owner: '王小明' }, template: true, day: [12, 6]
  },
  {
    key: 'e7', branch: '项目', title: '周会纪要',
    bodyMd: '讨论了下一季度的排期。', fields: {}, day: [12, 7]
  }
]

const SECRET_TITLE = '体检报告（敏感）'
const SECRET_BODY = 'S25B-UI-ENC-MARKER 血压与血脂'
const SECRET_LEGACY_BODY = 'S25B-UI-LEGACY-MARKER 存量敏感明文'
const SECRET_MARKERS = ['S25B-UI-ENC-MARKER', 'S25B-UI-LEGACY-MARKER']

/** 期望的分支表（顺序 = 建库顺序） */
const BRANCHES = [
  { role: '我自己', name: '日常', count: 4, path: '我自己 / 日常' },
  { role: '我自己', name: '心情', count: 1, path: '我自己 / 心情' },
  { role: '工作', name: '项目', count: 2, path: '工作 / 项目' }
]

async function seedPhone({ workspace }) {
  const { openAppDatabase } = require('../../out/verify/main/db/index.js')
  const { createTestEntryCrypto } = require('../../out/verify/scripts/lib/test-entry-crypto.js')
  const { buildPhoneBundle } = require('../../out/verify/main/mobile/phone-bundle.js')
  const { renderPhonePackage } = require('../../out/verify/main/mobile/phone-page.js')

  const dir = join(workspace, 'phone-src')
  mkdirSync(dir, { recursive: true })
  const app = openAppDatabase(join(dir, 'second-brain.db'), { crypto: createTestEntryCrypto() })
  try {
    const { roles, branches, entries, templates } = app.repos
    const db = app.db
    const me = roles.create({ name: '我自己' })
    const work = roles.create({ name: '工作' })
    const daily = branches.create({ roleId: me.id, name: '日常' })
    const mood = branches.create({ roleId: me.id, name: '心情' })
    const project = branches.create({ roleId: work.id, name: '项目' })
    const enc = branches.create({ roleId: me.id, name: '体检', securityOverride: 'encrypted' })
    branches.create({ roleId: work.id, name: '空分支' })

    const tpl = templates.create({
      name: '工作记录',
      fields: [
        { key: 'stage', type: 'text', label: '阶段' },
        { key: 'owner', type: 'text', label: '负责人' }
      ]
    })

    const branchOf = { 日常: daily, 心情: mood, 项目: project }
    const stamp = db.prepare('UPDATE entry SET created_at = :ts WHERE id = :id')
    for (const item of PUBLIC_ENTRIES) {
      const created = entries.create({
        primaryBranchId: branchOf[item.branch].id,
        title: item.title,
        bodyMd: item.bodyMd,
        roleIds: [branchOf[item.branch].roleId],
        templateId: item.template ? tpl.id : undefined,
        fields: item.fields
      })
      stamp.run({ ts: new Date(2026, item.day[0] - 1, item.day[1], 9, 0, 0).getTime(), id: created.id })
    }

    entries.create({
      primaryBranchId: enc.id, title: SECRET_TITLE, bodyMd: SECRET_BODY,
      roleIds: [me.id], security: 'encrypted', fields: { note: 'S25B-UI-ENC-FIELD' }
    })
    db.prepare(
      `INSERT INTO entry (id, primary_branch_id, title, body_md, template_id, fields, security, created_at, updated_at)
       VALUES (:id, :branchId, :title, :bodyMd, NULL, '{}', 'encrypted', :ts, :ts)`
    ).run({ id: 's25b-ui-legacy', branchId: daily.id, title: '体检旧明文', bodyMd: SECRET_LEGACY_BODY, ts: Date.UTC(2026, 11, 8) })

    const bundle = buildPhoneBundle({ repos: app.repos, appVersion: '0.1.0' })
    writeFileSync(join(workspace, 'phone.html'), renderPhonePackage(bundle), 'utf8')
    writeFileSync(join(workspace, 'phone-nohidden.html'), renderPhonePackage({ ...bundle, hasHidden: false, branches: bundle.branches.map(b => ({ ...b, roleName: 'constructor', path: 'constructor / ' + 'A'.repeat(150) })) }), 'utf8')
    return { bundle }
  } finally {
    app.close()
  }
}

module.exports = { PUBLIC_ENTRIES, BRANCHES, SECRET_TITLE, SECRET_BODY, SECRET_LEGACY_BODY, SECRET_MARKERS, seedPhone }

/* ── 真应用导出入口那一轮用的隔离库：公开分支 + 加密分支（写完即锁）── */
const APP_PW = 'S25B手机只读导出验收密码'
const APP_PUBLIC = [
  { title: '公开条目甲-手机可读', bodyMd: '公开正文甲，写在公开分支里。' },
  { title: '公开条目乙-手机可读', bodyMd: '公开正文乙，写在公开分支里。' },
  { title: '公开条目丙-手机可读', bodyMd: '公开正文丙，写在公开分支里。' }
]
const APP_SECRET_TITLE = '仅测试敏感标题-绝密'
const APP_SECRET_BODY = '仅测试敏感正文-绝密'

async function seedApp({ userData }) {
  const { openAppDatabase } = require('../../out/verify/main/db/index.js')
  const { Vault } = require('../../out/verify/main/crypto/vault.js')
  const { VaultStore } = require('../../out/verify/main/crypto/store.js')
  const { lazyEntryCrypto } = require('../../out/verify/main/vault/entry-crypto.js')
  let vault = null
  const app = openAppDatabase(join(userData, 'second-brain.db'), { crypto: lazyEntryCrypto(() => vault) })
  try {
    const { roles, branches, entries: es } = app.repos
    const role = roles.create({ name: '手机只读验收角色' })
    const pub = branches.create({ roleId: role.id, name: '公开分支' })
    const sec = branches.create({ roleId: role.id, name: '加密分支', securityOverride: 'encrypted' })
    for (const item of APP_PUBLIC) {
      es.create({ roleIds: [role.id], primaryBranchId: pub.id, title: item.title, bodyMd: item.bodyMd, security: 'public' })
    }
    vault = new Vault(new VaultStore(userData), app.db)
    await vault.initialize(APP_PW)
    es.create({ roleIds: [role.id], primaryBranchId: sec.id, title: APP_SECRET_TITLE, bodyMd: APP_SECRET_BODY, security: 'encrypted' })
    vault.lock()
  } finally {
    app.close()
  }
}

module.exports.APP_PW = APP_PW
module.exports.APP_PUBLIC = APP_PUBLIC
module.exports.APP_SECRET_TITLE = APP_SECRET_TITLE
module.exports.APP_SECRET_BODY = APP_SECRET_BODY
module.exports.seedApp = seedApp
