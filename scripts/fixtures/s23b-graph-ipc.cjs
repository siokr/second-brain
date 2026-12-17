const { app, ipcMain } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

/*
 * S23B 关系图锁定投影的真实主进程夹具：
 * 同一角色下 1 个公开分支（2 条可见条目）+ 1 个加密分支（1 → 2 条敏感条目）。
 * 通过真实 registerGraphIpc 走 graph:query / graph:layout，分别取解锁、锁定(1 条)、
 * 锁定(2 条) 与再次解锁的快照，用来验证锁定时两条与一条敏感内容对外完全一致。
 */
const output = process.argv.find((arg) => arg.startsWith('--result='))?.slice('--result='.length)

app.whenReady().then(async () => {
  const { openAppDatabase } = require('../../out/verify/main/db/index.js')
  const { registerGraphIpc } = require('../../out/verify/main/ipc/graph.js')
  const { createTestEntryCrypto } = require('../../out/verify/scripts/lib/test-entry-crypto.js')
  const crypto = createTestEntryCrypto()
  const database = openAppDatabase(join(app.getPath('userData'), 'demo.db'), { crypto })
  const { roles, branches, entries, refs } = database.repos
  const role = roles.create({ name: '图锁定角色' })
  const pub = branches.create({ roleId: role.id, name: '公开分支' })
  const sec = branches.create({ roleId: role.id, name: '加密分支', securityOverride: 'encrypted' })
  const visibleA = entries.create({ primaryBranchId: pub.id, title: '公开条目甲', roleIds: [role.id] })
  const visibleB = entries.create({ primaryBranchId: pub.id, title: '公开条目乙', roleIds: [role.id] })
  const secretA = entries.create({ primaryBranchId: sec.id, title: '仅测试敏感条目甲', roleIds: [role.id], security: 'encrypted' })
  refs.add({ entryId: visibleA.id, branchId: sec.id, note: '可见条目引用加密分支' })
  refs.add({ entryId: secretA.id, branchId: pub.id, note: '仅测试敏感条目引用公开分支' })

  const handlers = new Map()
  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => {
    handlers.set(channel, listener)
    return originalHandle(channel, listener)
  }
  let locked = false
  registerGraphIpc({ getRepos: () => database.repos, isVaultLocked: () => locked })
  const call = (channel, ...args) => handlers.get(channel)(null, ...args)
  const query = () => call('graph:query', { scopeKey: 'all', showParentEdges: true, showReferenceEdges: true, query: '', focusNodeId: null, hops: 0, expandedBranchIds: [pub.id, sec.id] })
  const snapshot = async () => ({ graph: await query(), layout: await call('graph:layout') })

  const unlocked = await snapshot()
  locked = true
  crypto.setLocked(true)
  const one = await snapshot()
  locked = false
  crypto.setLocked(false)
  const secretB = entries.create({ primaryBranchId: sec.id, title: '仅测试敏感条目乙', roleIds: [role.id], security: 'encrypted' })
  locked = true
  crypto.setLocked(true)
  const two = await snapshot()
  locked = false
  crypto.setLocked(false)
  const reUnlocked = { graph: await query() }

  writeFileSync(output, JSON.stringify({
    ids: { roleId: role.id, pubId: pub.id, secId: sec.id, visible: [visibleA.id, visibleB.id], secret: [secretA.id, secretB.id] },
    unlocked, one, two, reUnlocked
  }))
  database.close()
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
