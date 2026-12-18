'use strict'
/*
 * S24C 搜索界面验收的隔离演示库（全部在 withElectronFixture 的 mkdtemp 目录里）。
 *
 * main   6 条公开条目：覆盖关键词字面命中（番茄）、语义改写命中（抽卡 / 周末放松）、
 *        多命中排序、无关问题无结果；另带 pulls / overtimeHours 字段验证字段筛选。
 * locked 2 条公开 + 1 条真 Vault 加密条目（写完即锁）：语义检索不得返回/泄漏敏感内容，
 *        只给 complete=false 布尔与固定提示语（D51）。
 * notReady 1 条公开 + 在 workspace 里放一个普通文件，充当「无法创建的模型缓存目录」。
 */
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const PW = 'S24C搜索界面验收密码'

/** 期望值的人工核对表（顺序 = 种子顺序，与实现无关） */
const PUBLIC_ENTRIES = [
  { title: '周末去公园散步', bodyMd: '天气很好，沿着湖边走了两圈，回来的时候心情放松了不少。', fields: {} },
  { title: '今天抽卡运气很差', bodyMd: '十连歪了三次，攒了好久的石头全没了，想要的角色一直没抽到。', fields: { pulls: 120 } },
  { title: '做了一道番茄炒蛋当晚饭', bodyMd: '先把番茄炒出汁，再倒入鸡蛋，拌饭吃特别香。', fields: {} },
  { title: '最近工作压力大', bodyMd: '经常加班到很晚，项目上线前几乎每天都睡不好。', fields: { overtimeHours: 36 } },
  { title: '学习 Rust 所有权与借用检查器', bodyMd: '读完了所有权那一章，借用检查器的规则终于弄明白了一些。', fields: {} },
  { title: '雨天里的咖啡店', bodyMd: '下雨的午后窝在窗边喝拿铁，看了一本小说。', fields: {} }
]

const LOCKED_PUBLIC = [PUBLIC_ENTRIES[0], PUBLIC_ENTRIES[2]]
const SECRET_TOKENS = ['绝密抽卡记录', '绝密正文：十连歪了三次', '绝密字段-抽卡']
const LOCKED_SECRET = {
  title: SECRET_TOKENS[0],
  bodyMd: `${SECRET_TOKENS[1]}，想要的角色一直没有抽到。`,
  fields: { secret: SECRET_TOKENS[2] }
}

function makeRepos(userData, crypto) {
  const { openAppDatabase } = require('../../out/verify/main/db/index.js')
  return openAppDatabase(join(userData, 'second-brain.db'), { crypto })
}

function seedPublicEntries(app, entries) {
  const { roles, branches, entries: repo } = app.repos
  const role = roles.create({ name: 'S24 搜索验收角色' })
  const branch = branches.create({ roleId: role.id, name: '日常记录' })
  for (const entry of entries) {
    repo.create({
      roleIds: [role.id],
      primaryBranchId: branch.id,
      title: entry.title,
      bodyMd: entry.bodyMd,
      security: 'public',
      fields: entry.fields
    })
  }
  return { role, branch }
}

/** 公开库：不需要保险库，用测试加密适配器（public 条目不涉及密文）。 */
async function seedMain({ userData }) {
  const { createTestEntryCrypto } = require('../../out/verify/scripts/lib/test-entry-crypto.js')
  const app = makeRepos(userData, createTestEntryCrypto())
  try {
    seedPublicEntries(app, PUBLIC_ENTRIES)
  } finally {
    app.close()
  }
}

/** 公开 2 条 + 真 Vault 加密分支 1 条；写完即锁定，与真实用户的加密分支同一条路径。 */
async function seedLocked({ userData }) {
  const { Vault } = require('../../out/verify/main/crypto/vault.js')
  const { VaultStore } = require('../../out/verify/main/crypto/store.js')
  const { lazyEntryCrypto } = require('../../out/verify/main/vault/entry-crypto.js')
  let vault = null
  const app = makeRepos(userData, lazyEntryCrypto(() => vault))
  try {
    const { roles, branches } = app.repos
    const role = roles.create({ name: 'S24 锁定态验收角色' })
    const pub = branches.create({ roleId: role.id, name: '公开分支' })
    const sec = branches.create({ roleId: role.id, name: '加密分支', securityOverride: 'encrypted' })
    for (const entry of LOCKED_PUBLIC) {
      app.repos.entries.create({
        roleIds: [role.id], primaryBranchId: pub.id,
        title: entry.title, bodyMd: entry.bodyMd, security: 'public', fields: entry.fields
      })
    }
    vault = new Vault(new VaultStore(userData), app.db)
    await vault.initialize(PW)
    app.repos.entries.create({
      roleIds: [role.id], primaryBranchId: sec.id,
      title: LOCKED_SECRET.title, bodyMd: LOCKED_SECRET.bodyMd,
      security: 'encrypted', fields: LOCKED_SECRET.fields
    })
    vault.lock()
  } finally {
    app.close()
  }
}

/** 模型未就绪轮：1 条公开条目 + 一个占位普通文件（作为 SECOND_BRAIN_MODEL_CACHE）。 */
async function seedNotReady({ userData, workspace }) {
  writeFileSync(join(workspace, 'model-cache-is-a-file'), 'not a directory\n')
  const { createTestEntryCrypto } = require('../../out/verify/scripts/lib/test-entry-crypto.js')
  const app = makeRepos(userData, createTestEntryCrypto())
  try {
    seedPublicEntries(app, [PUBLIC_ENTRIES[0]])
  } finally {
    app.close()
  }
}

module.exports = { PW, PUBLIC_ENTRIES, LOCKED_PUBLIC, SECRET_TOKENS, seedMain, seedLocked, seedNotReady }
