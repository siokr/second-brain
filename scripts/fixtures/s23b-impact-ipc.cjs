const { app, ipcMain } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

/*
 * S23B 分支删除影响（data:branches:impact / remove）的真实主进程夹具：
 * 公开分支（1 条可见条目 + 1 个公开子分支 + 1 条来自敏感条目的旁支引用）、
 * 加密分支（1 → 2 条敏感条目、1 条来自可见条目的引用）、空分支。
 * 取解锁、锁定(1 条敏感)、锁定(2 条敏感)、再次解锁的快照，以及锁定时删除的报错文本。
 */
const output = process.argv.find((arg) => arg.startsWith('--result='))?.slice('--result='.length)

app.whenReady().then(async () => {
  const { openAppDatabase } = require('../../out/verify/main/db/index.js')
  const { registerDataIpc } = require('../../out/verify/main/ipc/data.js')
  const { createTestEntryCrypto } = require('../../out/verify/scripts/lib/test-entry-crypto.js')
  const crypto = createTestEntryCrypto()
  const database = openAppDatabase(join(app.getPath('userData'), 'demo.db'), { crypto })
  const { roles, branches, entries, refs } = database.repos
  const role = roles.create({ name: '删除影响角色' })
  const pub = branches.create({ roleId: role.id, name: '公开分支' })
  branches.create({ roleId: role.id, parentId: pub.id, name: '公开子分支' })
  const sec = branches.create({ roleId: role.id, name: '加密分支', securityOverride: 'encrypted' })
  const empty = branches.create({ roleId: role.id, name: '空分支' })
  const visible = entries.create({ primaryBranchId: pub.id, title: '公开条目', roleIds: [role.id] })
  const secretA = entries.create({ primaryBranchId: sec.id, title: '仅测试敏感甲', roleIds: [role.id], security: 'encrypted' })
  refs.add({ entryId: visible.id, branchId: sec.id, note: '可见条目引用加密分支' })
  refs.add({ entryId: secretA.id, branchId: pub.id, note: '仅测试敏感引用公开分支' })

  const handlers = new Map()
  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => {
    handlers.set(channel, listener)
    return originalHandle(channel, listener)
  }
  let locked = false
  registerDataIpc({ getRepos: () => database.repos, isVaultLocked: () => locked, attachmentsRoot: app.getPath('userData') })
  const call = (channel, ...args) => handlers.get(channel)(null, ...args)
  const snap = async () => ({
    pub: await call('data:branches:impact', pub.id),
    sec: await call('data:branches:impact', sec.id),
    empty: await call('data:branches:impact', empty.id)
  })
  const attempt = async (id) => {
    try {
      await call('data:branches:remove', id)
      return { ok: true, message: null }
    } catch (error) {
      return { ok: false, message: String(error?.message ?? error) }
    }
  }

  const unlocked = await snap()
  locked = true
  crypto.setLocked(true)
  const one = await snap()
  const lockedRemoveSec = await attempt(sec.id)
  const lockedRemovePub = await attempt(pub.id)
  const lockedRemoveEmpty = await attempt(empty.id)
  const emptyAfterLockedRemove = Boolean(branches.get(empty.id))
  locked = false
  crypto.setLocked(false)
  const secretB = entries.create({ primaryBranchId: sec.id, title: '仅测试敏感乙', roleIds: [role.id], security: 'encrypted' })
  locked = true
  crypto.setLocked(true)
  const two = await snap()
  locked = false
  crypto.setLocked(false)
  const unlockedRemoveSec = await attempt(sec.id)
  const restored = await snap()

  writeFileSync(output, JSON.stringify({
    ids: { roleId: role.id, pubId: pub.id, secId: sec.id, emptyId: empty.id, secret: [secretA.id, secretB.id] },
    unlocked, one, two, restored, lockedRemoveSec, lockedRemovePub, lockedRemoveEmpty, emptyAfterLockedRemove, unlockedRemoveSec
  }))
  database.close()
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
