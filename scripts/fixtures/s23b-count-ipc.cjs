const { app, ipcMain } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const output = process.argv.find((arg) => arg.startsWith('--result='))?.slice(9)
app.whenReady().then(() => {
  const { openAppDatabase } = require('../../out/verify/main/db/index.js')
  const { registerDataIpc } = require('../../out/verify/main/ipc/data.js')
  const { createTestEntryCrypto } = require('../../out/verify/scripts/lib/test-entry-crypto.js')
  const crypto = createTestEntryCrypto()
  const database = openAppDatabase(join(app.getPath('userData'), 'demo.db'), { crypto })
  const { roles, branches, entries, weights } = database.repos
  const role = roles.create({ name: '演示角色' })
  const publicBranch = branches.create({ roleId: role.id, name: '公开' })
  const privateBranch = branches.create({ roleId: role.id, name: '加密', securityOverride: 'encrypted' })
  entries.create({ primaryBranchId: publicBranch.id, title: '公开条目', roleIds: [role.id] })
  entries.create({ primaryBranchId: privateBranch.id, title: '敏感条目甲', roleIds: [role.id] })
  weights.touchVisit('branch', privateBranch.id)
  const handlers = new Map()
  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => { handlers.set(channel, listener); return originalHandle(channel, listener) }
  let locked = false
  registerDataIpc({ getRepos: () => database.repos, isVaultLocked: () => locked, attachmentsRoot: app.getPath('userData') })
  const call = (channel, ...args) => handlers.get(channel)(null, ...args)
  const unlocked = { stats: call('data:roles:stats'), heat: call('data:branches:weights', role.id) }
  locked = true
  crypto.setLocked(true)
  const one = { stats: call('data:roles:stats'), heat: call('data:branches:weights', role.id) }
  crypto.setLocked(false)
  entries.create({ primaryBranchId: privateBranch.id, title: '敏感条目乙', roleIds: [role.id] })
  locked = true
  crypto.setLocked(true)
  const two = { stats: call('data:roles:stats'), heat: call('data:branches:weights', role.id) }
  writeFileSync(output, JSON.stringify({ roleId: role.id, privateBranchId: privateBranch.id, unlocked, one, two }))
  database.close()
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
