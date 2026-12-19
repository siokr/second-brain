import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { withElectronFixture } from '../electron-ui-fixture.mjs'
import kit from './s24-search-ui-kit.cjs'
import demo from './s24-search-ui-seed.cjs'

const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../../out/verify/main/db/index.js')
const { Vault } = require('../../out/verify/main/crypto/vault.js')
const { VaultStore } = require('../../out/verify/main/crypto/store.js')
const { lazyEntryCrypto } = require('../../out/verify/main/vault/entry-crypto.js')

export const answer = '阅读器后端端口为 8081。'
export const question = '阅读器后端端口是什么？'
export const draft = '上线前再检查一次配置。此处修改尚未保存。'
export const title = '阅读器 · 本地调试'
export const paragraph = '先启动后端服务，再打开阅读器。'
export const hidden = ['C_隐藏路径', 'C_隐藏标题', 'C_隐藏正文', '旅行笔记', 'D_其他标题', 'D_其他正文']

async function seed({ userData }) {
  let vault
  const app = openAppDatabase(join(userData, 'second-brain.db'), { crypto: lazyEntryCrypto(() => vault) })
  try {
    vault = new Vault(new VaultStore(userData), app.db)
    await vault.initialize(demo.PW)
    const { roles, branches, entries } = app.repos
    const roleId = roles.create({ name: '工作' }).id
    const other = roles.create({ name: '生活' }).id
    const root = branches.create({ roleId, name: '阅读器', sort: 0 }).id
    const child = branches.create({ roleId, name: '发布记录', parentId: root, sort: 1 }).id
    const secret = branches.create({ roleId, name: hidden[0], securityOverride: 'encrypted', sort: 2 }).id
    const foreign = branches.create({ roleId: other, name: hidden[3] }).id
    const note = (primaryBranchId, title, bodyMd, security = 'public') => entries.create({
      title, primaryBranchId, bodyMd, security, roleIds: [primaryBranchId === foreign ? other : roleId]
    })
    const old = note(root, '迁移记录', '旧版数据保留在归档目录。')
    app.db.prepare('UPDATE entry SET created_at=1 WHERE id=:id').run({ id: old.id })
    app.db.transaction(() => {
      for (let i = 0; i < 201; i++) note(root, '工作记录 ' + i, '开发日志')
    })
    assert.ok(!entries.listByBranch(root).some(e => e.id === old.id))
    note(child, '版本发布', '部署前备份。')
    note(secret, hidden[1], hidden[2] + ' 端口', 'encrypted')
    note(foreign, hidden[4], hidden[5] + ' 端口')
    note(root, '性能分析', '启动过程。'.repeat(110) + '首次渲染耗时' + '工作线程。'.repeat(110))
    const a = note(root, title, [paragraph, answer, '联调完成后关闭服务。', answer].join('\n\n'))
    app.db.prepare('UPDATE entry SET created_at=created_at+1000 WHERE id=:id').run({ id: a.id })
    return { entryId: a.id }
  } finally {
    vault?.lock()
    app.close()
  }
}

// 在构建副本里让真实 IPC 结果停在桥接返回处。由页面显式放行，不依赖机器时序。
export async function withQaApp(verify, mutate = () => {}) {
  const tmp = join(kit.ROOT, 'tmp')
  mkdirSync(tmp, { recursive: true })
  const app = mkdtempSync(join(tmp, 's26c-build-'))
  try {
    for (const part of ['main', 'preload', 'renderer']) {
      cpSync(join(process.argv[3] || join(kit.ROOT, 'out'), part), join(app, part), { recursive: true })
    }
    writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'second-brain', version: '0.1.0', main: 'main/index.js' }))
    const file = join(app, 'preload/index.js')
    let src = readFileSync(file, 'utf8')
    for (const name of ['SEARCH', 'LOCATE']) {
      const call = 'electron.ipcRenderer.invoke(IPC.QA_' + name + ', payload)'
      assert.equal(src.split(call).length, 2)
      src = src.replace(call, call + `.then(async value => {
        const d = document.documentElement.dataset
        if (d.qaPause === '${name}') {
          delete d.qaPause
          d.qaPending = '${name}'
          await new Promise(resolve => window.addEventListener('qa-resume', resolve, { once: true }))
          delete d.qaPending
        }
        return value
      })`)
    }
    writeFileSync(file, src)
    mutate(app)
    await withElectronFixture({
      root: kit.ROOT, label: 's26c-qa', app, seed, acceptDialog: () => true
    }, verify)
  } finally {
    rmSync(app, { recursive: true, force: true })
  }
}
