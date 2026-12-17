/**
 * S23B 第三片：搜索 / 导出在锁定态下「一条 vs 两条敏感内容」必须完全一样。
 *
 * 这是 D51 的可执行判据：只要两边的提示、文件内容差一个字节，界面或导出文件
 * 就成了「加密分支里到底有几条」的探针。
 *
 * 跑在真 Electron 里（真 ipcMain、真 dialog 替身），结果写成 JSON 交给
 * scripts/verify-s23b-search-export.mjs 断言。
 */
const { app, dialog, ipcMain } = require('electron')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const output = process.argv.find((arg) => arg.startsWith('--result='))?.slice(9)

app.whenReady().then(async () => {
  const { openAppDatabase } = require('../../out/verify/main/db/index.js')
  const { registerSearchIpc } = require('../../out/verify/main/ipc/search.js')
  const { registerExportIpc } = require('../../out/verify/main/ipc/export.js')
  const { createTestEntryCrypto } = require('../../out/verify/scripts/lib/test-entry-crypto.js')

  const userData = app.getPath('userData')
  const outDir = join(userData, 'exports')
  mkdirSync(outDir, { recursive: true })

  const crypto = createTestEntryCrypto()
  const database = openAppDatabase(join(userData, 'demo.db'), { crypto })
  const { roles, branches, entries } = database.repos

  let savedTo = ''
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: savedTo })

  const handlers = new Map()
  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => {
    handlers.set(channel, listener)
    return originalHandle(channel, listener)
  }

  let locked = false
  registerSearchIpc({ getRepos: () => database.repos, isVaultLocked: () => locked })
  registerExportIpc({
    getContext: () => ({
      db: database.db,
      repos: database.repos,
      dbPath: join(userData, 'demo.db'),
      backupsRoot: join(userData, 'backups'),
      unlocked: !locked
    })
  })
  const call = async (channel, ...args) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler registered for ${channel}`)
    return handler(null, ...args)
  }

  const role = roles.create({ name: 'S23B 出口锁验收角色' })
  const publicBranch = branches.create({ roleId: role.id, name: '公开分支' })
  const secretBranch = branches.create({ roleId: role.id, name: '加密分支', securityOverride: 'encrypted' })

  entries.create({ primaryBranchId: publicBranch.id, title: '可见标题甲', bodyMd: '可见正文甲 拉面', roleIds: [role.id] })
  entries.create({ primaryBranchId: publicBranch.id, title: '可见标题乙', bodyMd: '可见正文乙 拉面', roleIds: [role.id] })

  /* 敏感条目必须在解锁态写入：锁定态加密字段写不进去 */
  entries.create({
    primaryBranchId: secretBranch.id,
    title: '敏感标题甲',
    bodyMd: '敏感正文甲 拉面',
    security: 'encrypted',
    fields: { secret: '敏感字段甲' },
    roleIds: [role.id]
  })

  const snapshot = async () => {
    const search = await call('search:run', { query: '拉面' })
    const exports = {}
    for (const format of ['markdown', 'json']) {
      savedTo = join(outDir, `locked-${format}-${Object.keys(exports).length}.out`)
      const result = await call('export:data', { format, scope: { kind: 'all' } })
      exports[format] = {
        result,
        content: result && result.ok ? readFileSync(savedTo, 'utf8') : ''
      }
    }
    return { search, exports }
  }

  unlocked = false
  locked = true
  crypto.setLocked(true)
  const one = await snapshot()

  /* 加第二条敏感内容：解锁写、再锁上。对外一切必须与 one 完全相同 */
  crypto.setLocked(false)
  locked = false
  entries.create({
    primaryBranchId: secretBranch.id,
    title: '敏感标题乙',
    bodyMd: '敏感正文乙 拉面',
    security: 'encrypted',
    fields: { secret: '敏感字段乙' },
    roleIds: [role.id]
  })
  locked = true
  crypto.setLocked(true)
  const two = await snapshot()

  /* 解锁后必须恢复：计数、命中、导出都以真实数量出现 */
  locked = false
  crypto.setLocked(false)
  const unlockedState = await snapshot()

  writeFileSync(
    output,
    JSON.stringify({
      ids: { publicBranch: publicBranch.id, secretBranch: secretBranch.id },
      one,
      two,
      unlocked: unlockedState
    })
  )
  database.close()
  app.quit()
}).catch((error) => {
  console.error(error)
  app.exit(1)
})
