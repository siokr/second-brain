'use strict'
/*
 * S23D 统计界面验收的隔离造数器：只写临时 userData 下的库，不读真实 记忆库/。
 *
 * 人工核对（seedLibrary 的公开/shared 数据，5 条）：
 *   月：2026-01=2（含 01-31 23:59 北京月界）、2026-02=0（只有一条已软删）、2026-03=2（含 03-01 00:00）、2026-04=1
 *   角色：生活 3、学习 2、工作 2（空角色不出现）→ 占比分母是归属条数合计 7：42.9% / 28.6% / 28.6%
 *   分支：工作主分支 2、生活主分支 2、学习主分支 1（空分支只被旁支引用，不出现；旁支引用不计热度）
 * 解锁后追加 3 条敏感（甲 encrypted / 乙 strict / 丙 encrypted），落在 1/3/4 月，2 月仍为空档：
 *   总数 8；月 3/0/3/2；角色 生活 5、工作 4、学习 3（合计 12 → 41.7% / 33.3% / 25%）；
 *   分支 工作主分支 4、生活主分支 3、学习主分支 1。
 */
const { join } = require('node:path')
const { openAppDatabase } = require('../../out/verify/main/db/index.js')
const { Vault } = require('../../out/verify/main/crypto/vault.js')
const { VaultStore } = require('../../out/verify/main/crypto/store.js')
const { lazyEntryCrypto } = require('../../out/verify/main/vault/entry-crypto.js')

const PW = 'S23D统计界面验收密码'
const bj = (y, m, d, h, min = 0) => Date.UTC(y, m - 1, d, h - 8, min)
const ROLE_NAMES = ['工作', '生活', '学习', '空角色']
const BRANCH_NAMES = ['工作主分支', '生活主分支', '学习主分支', '空分支']

const HIDDEN = [
  { tag: '甲', security: 'encrypted', month: 1, day: 20, branch: 0, roles: [0, 2] },
  { tag: '乙', security: 'strict', month: 3, day: 12, branch: 1, roles: [1] },
  { tag: '丙', security: 'encrypted', month: 4, day: 8, branch: 0, roles: [0, 1] }
].map((h) => ({
  ...h,
  title: `仅测试敏感标题${h.tag}-绝密`, body: `仅测试敏感正文${h.tag}-绝密`, field: `仅测试敏感字段${h.tag}-绝密`,
  draftTitle: `仅测试敏感标题${h.tag}-初稿`, draftBody: `仅测试敏感正文${h.tag}-初稿`, draftField: `仅测试敏感字段${h.tag}-初稿`
}))
const SECRETS = HIDDEN.flatMap((h) => [h.title, h.body, h.field, h.draftTitle, h.draftBody, h.draftField])
const ONLY_SECRETS = ['仅测试敏感标题-唯一', '仅测试敏感正文-唯一', '仅测试敏感字段-唯一']

async function seedLibrary(userData, hiddenCount = 3) {
  let vault = null
  const app = openAppDatabase(join(userData, 'second-brain.db'), { crypto: lazyEntryCrypto(() => vault) })
  try {
    const { roles, branches, entries, refs } = app.repos
    const r = ROLE_NAMES.map((name) => roles.create({ name }))
    const b = BRANCH_NAMES.map((name, i) => branches.create({ roleId: r[i].id, name }))
    const at = (id, ms) => app.db.prepare('UPDATE entry SET created_at = :c WHERE id = :id').run({ c: ms, id })
    const add = (title, branch, roleIdx, security, ms) => {
      const row = entries.create({ primaryBranchId: b[branch].id, title, bodyMd: '公开正文', security, roleIds: roleIdx.map((i) => r[i].id) })
      at(row.id, ms)
      return row
    }
    add('公开条目一', 0, [0], 'public', bj(2026, 1, 15, 10))
    add('公开条目二', 0, [0, 1], 'shared', bj(2026, 1, 31, 23, 59))
    const v3 = add('公开条目三', 1, [1], 'public', bj(2026, 3, 1, 0, 0))
    const v4 = add('公开条目四', 1, [1, 2], 'shared', bj(2026, 3, 10, 12))
    add('公开条目五', 2, [2], 'public', bj(2026, 4, 6, 9))
    const dead = add('已删除条目-不应计入', 1, [1, 2], 'public', bj(2026, 2, 10, 9))
    entries.softDelete(dead.id)
    /* 两条旁支引用（空分支 / 工作主分支）：都不得计入分支热度，空分支也不得出现。 */
    refs.add({ entryId: v4.id, branchId: b[3].id, weightManual: 0.5, note: '仅旁支引用' })
    refs.add({ entryId: v3.id, branchId: b[0].id, weightManual: 0.4, note: '仅旁支引用' })

    vault = new Vault(new VaultStore(userData), app.db)
    await vault.initialize(PW)
    for (const h of HIDDEN.slice(0, hiddenCount)) {
      const row = entries.create({
        primaryBranchId: b[h.branch].id, title: h.draftTitle, bodyMd: h.draftBody, security: h.security,
        fields: { secret: h.draftField }, roleIds: h.roles.map((i) => r[i].id)
      })
      entries.update(row.id, { title: h.title, bodyMd: h.body, fields: { secret: h.field } })
      at(row.id, bj(2026, h.month, h.day, 9))
    }
    vault.lock()
  } finally {
    app.close()
  }
}

/** 锁定态下只有敏感内容的库：没有任何可见条目，但 hasHidden 为真。 */
async function seedHiddenOnly(userData) {
  let vault = null
  const app = openAppDatabase(join(userData, 'second-brain.db'), { crypto: lazyEntryCrypto(() => vault) })
  try {
    const { roles, branches, entries } = app.repos
    const role = roles.create({ name: '工作' })
    const branch = branches.create({ roleId: role.id, name: '工作主分支' })
    vault = new Vault(new VaultStore(userData), app.db)
    await vault.initialize(PW)
    const row = entries.create({
      primaryBranchId: branch.id, title: ONLY_SECRETS[0], bodyMd: ONLY_SECRETS[1], security: 'encrypted',
      fields: { secret: ONLY_SECRETS[2] }, roleIds: [role.id]
    })
    app.db.prepare('UPDATE entry SET created_at = :c WHERE id = :id').run({ c: bj(2026, 1, 10, 9), id: row.id })
    vault.lock()
  } finally {
    app.close()
  }
}

module.exports = { PW, ROLE_NAMES, BRANCH_NAMES, SECRETS, ONLY_SECRETS, seedLibrary, seedHiddenOnly }
