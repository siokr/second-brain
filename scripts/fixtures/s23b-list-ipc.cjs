const { app, ipcMain } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const output = process.argv.find((arg) => arg.startsWith('--result='))?.slice(9)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

app.whenReady().then(async () => {
  const { openAppDatabase } = require('../../out/verify/main/db/index.js')
  const { registerDataIpc } = require('../../out/verify/main/ipc/data.js')
  const { createTestEntryCrypto } = require('../../out/verify/scripts/lib/test-entry-crypto.js')
  const { saveContent } = require('../../out/verify/main/storage/content-store.js')
  const crypto = createTestEntryCrypto()
  const userData = app.getPath('userData')
  const attachmentsRoot = join(userData, 'attachments')
  mkdirSync(attachmentsRoot, { recursive: true })
  const database = openAppDatabase(join(userData, 'demo.db'), { crypto })
  const { roles, branches, entries, refs, attachments, weights } = database.repos

  const handlers = new Map()
  const originalHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => { handlers.set(channel, listener); return originalHandle(channel, listener) }
  let locked = false
  registerDataIpc({ getRepos: () => database.repos, isVaultLocked: () => locked, attachmentsRoot })
  const invoke = async (channel, ...args) => {
    try {
      const value = await handlers.get(channel)(null, ...args)
      return { ok: true, value: value instanceof Uint8Array ? { bytesBase64: Buffer.from(value).toString('base64') } : value }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  const utf8 = (text) => Uint8Array.from(Buffer.from(text, 'utf8'))
  const safe = (read) => {
    try { return read() } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
  }

  const role = roles.create({ name: 'S23B 列表验收角色' })
  const bp = branches.create({ roleId: role.id, name: '公开分支' })
  const bm = branches.create({ roleId: role.id, name: '混合分支' })
  const bs = branches.create({ roleId: role.id, name: '加密分支', securityOverride: 'encrypted' })
  const bd = branches.create({ roleId: role.id, name: '软删分支', securityOverride: 'encrypted' })
  const bl = branches.create({ roleId: role.id, name: '限量公开分支' })

  const p1Created = entries.create({ primaryBranchId: bp.id, title: '公开标题甲-初稿', bodyMd: '公开正文甲-初稿', security: 'public', roleIds: [role.id] })
  const p1 = entries.update(p1Created.id, { title: '公开标题甲-可见', bodyMd: '公开正文甲-可见' })
  const p2 = entries.create({ primaryBranchId: bp.id, title: '共享标题乙-可见', bodyMd: '共享正文乙-可见', security: 'shared', roleIds: [role.id] })
  const m1 = entries.create({ primaryBranchId: bm.id, title: '混合公开标题丙', bodyMd: '混合公开正文丙', roleIds: [role.id] })
  const s0 = entries.create({ primaryBranchId: bm.id, title: '仅测试混合敏感标题丙', bodyMd: '仅测试混合敏感正文丙', security: 'encrypted', fields: { secret: '仅测试混合敏感字段丙' }, roleIds: [role.id] })

  const s1Created = entries.create({ primaryBranchId: bs.id, title: '仅测试敏感标题甲-初稿', bodyMd: '仅测试敏感正文甲-初稿', security: 'encrypted', fields: { secret: '仅测试敏感字段甲-初稿' }, roleIds: [role.id] })
  const s1 = entries.update(s1Created.id, { title: '仅测试敏感标题甲-绝密', bodyMd: '仅测试敏感正文甲-绝密', fields: { secret: '仅测试敏感字段甲-绝密' } })
  const s1HistoryId = entries.listHistory(s1.id)[0].id

  const sd = entries.create({ primaryBranchId: bd.id, title: '仅测试软删敏感标题', bodyMd: '仅测试软删敏感正文', roleIds: [role.id] })
  entries.softDelete(sd.id)

  for (let i = 0; i < 100; i += 1) {
    entries.create({ primaryBranchId: bl.id, title: `限量可见条目-${String(i).padStart(3, '0')}`, bodyMd: '可见正文', security: 'public' })
  }
  await sleep(10)
  const sLimit = entries.create({ primaryBranchId: bl.id, title: '仅测试限量敏感标题', bodyMd: '仅测试限量敏感正文', security: 'encrypted', fields: { secret: '仅测试限量敏感字段' } })

  const p1Bytes = utf8('仅测试公开附件字节甲-锁定也可读')
  const p1Stored = await saveContent(attachmentsRoot, p1Bytes)
  const p1Attachment = attachments.add({ entryId: p1.id, sha256: p1Stored.sha256, filename: '仅测试公开附件甲.txt', mime: 'text/plain', size: p1Stored.size })
  const s1Bytes = utf8('仅测试敏感附件字节甲-不应外泄')
  const s1Stored = await saveContent(attachmentsRoot, s1Bytes)
  const s1Attachment = attachments.add({ entryId: s1.id, sha256: s1Stored.sha256, filename: '仅测试敏感附件甲.txt', mime: 'text/plain', size: s1Stored.size })

  const rp1 = refs.add({ entryId: p1.id, branchId: bp.id, weightManual: 0.25, note: '仅测试可见旁支备注甲' })
  const rp2 = refs.add({ entryId: p2.id, branchId: bp.id, weightManual: 0.42, note: '仅测试可见旁支备注乙' })
  const rs1 = refs.add({ entryId: s1.id, branchId: bp.id, weightManual: 0.37, note: '仅测试敏感旁支备注甲' })

  const baseline = {
    s1Title: s1.title, s1Body: s1.bodyMd,
    s1History: entries.listHistory(s1.id),
    s1Attachments: attachments.listByEntry(s1.id),
    s1Refs: refs.listByEntry(s1.id),
    s1Stat: weights.get('entry', s1.id),
    rs1: refs.get(rs1.id)
  }

  const unlockedOne = {
    listBp: await invoke('data:entries:list', bp.id),
    listBm: await invoke('data:entries:list', bm.id),
    listBs: await invoke('data:entries:list', bs.id),
    listBd: await invoke('data:entries:list', bd.id),
    refsBp: await invoke('data:refs:list-by-branch', bp.id),
    historyS1: await invoke('data:entries:history:list', s1.id),
    refsS1: await invoke('data:refs:list-by-entry', s1.id),
    attachmentsS1: await invoke('data:attachments:list', s1.id),
    readS1: await invoke('data:attachments:bytes', s1Stored.sha256)
  }

  locked = true
  crypto.setLocked(true)
  const lockedOne = {
    listBp: await invoke('data:entries:list', bp.id),
    listBm: await invoke('data:entries:list', bm.id),
    listBs: await invoke('data:entries:list', bs.id),
    listBd: await invoke('data:entries:list', bd.id),
    listBl: await invoke('data:entries:list', bl.id),
    refsBp: await invoke('data:refs:list-by-branch', bp.id)
  }
  const allowed = {
    historyP1: await invoke('data:entries:history:list', p1.id),
    attachmentsP1: await invoke('data:attachments:list', p1.id),
    readP1: await invoke('data:attachments:bytes', p1Stored.sha256),
    refsP1: await invoke('data:refs:list-by-entry', p1.id)
  }
  const denied = {
    historyList: await invoke('data:entries:history:list', s1.id),
    historyRestore: await invoke('data:entries:history:restore', s1.id, s1HistoryId),
    attachmentsList: await invoke('data:attachments:list', s1.id),
    attachmentsRead: await invoke('data:attachments:bytes', s1Stored.sha256),
    attachmentsAdd: await invoke('data:attachments:add', { entryId: s1.id, filename: '仅测试锁定拒收附件.txt', mime: 'text/plain', bytes: utf8('仅测试锁定拒收字节') }),
    touchVisit: await invoke('data:weights:touch', 'entry', s1.id),
    refsAdd: await invoke('data:refs:add', { entryId: s1.id, branchId: bm.id, note: '仅测试锁定拒收旁支', weightManual: 0.9 }),
    refsList: await invoke('data:refs:list-by-entry', s1.id),
    refsRemove: await invoke('data:refs:remove', rs1.id),
    refsSetWeight: await invoke('data:refs:set-weight', { refId: rs1.id, weightManual: 0.99 }),
    update: await invoke('data:entries:update', { entryId: s1.id, title: '仅测试篡改标题', bodyMd: '仅测试篡改正文' }),
    remove: await invoke('data:entries:remove', s1.id)
  }

  locked = false
  crypto.setLocked(false)
  const restoredOne = {
    listBp: await invoke('data:entries:list', bp.id),
    listBm: await invoke('data:entries:list', bm.id),
    listBs: await invoke('data:entries:list', bs.id),
    refsBp: await invoke('data:refs:list-by-branch', bp.id)
  }

  const s2Created = entries.create({ primaryBranchId: bs.id, title: '仅测试敏感标题乙-初稿', bodyMd: '仅测试敏感正文乙-初稿', security: 'strict', fields: { secret: '仅测试敏感字段乙-初稿' }, roleIds: [role.id] })
  const s2 = entries.update(s2Created.id, { title: '仅测试敏感标题乙-绝密', bodyMd: '仅测试敏感正文乙-绝密', fields: { secret: '仅测试敏感字段乙-绝密' } })
  const s2HistoryId = entries.listHistory(s2.id)[0].id
  const s2Bytes = utf8('仅测试敏感附件字节乙-不应外泄')
  const s2Stored = await saveContent(attachmentsRoot, s2Bytes)
  const s2Attachment = attachments.add({ entryId: s2.id, sha256: s2Stored.sha256, filename: '仅测试敏感附件乙.txt', mime: 'text/plain', size: s2Stored.size })
  const rs2 = refs.add({ entryId: s2.id, branchId: bp.id, weightManual: 0.61, note: '仅测试敏感旁支备注乙' })

  locked = true
  crypto.setLocked(true)
  const lockedTwo = {
    listBp: await invoke('data:entries:list', bp.id),
    listBm: await invoke('data:entries:list', bm.id),
    listBs: await invoke('data:entries:list', bs.id),
    refsBp: await invoke('data:refs:list-by-branch', bp.id)
  }
  const deniedTwo = {
    readS2Attachment: await invoke('data:attachments:bytes', s2Stored.sha256),
    historyS2: await invoke('data:entries:history:list', s2.id)
  }

  locked = false
  crypto.setLocked(false)
  const restoredTwo = {
    listBp: await invoke('data:entries:list', bp.id),
    listBm: await invoke('data:entries:list', bm.id),
    listBs: await invoke('data:entries:list', bs.id),
    listBd: await invoke('data:entries:list', bd.id),
    refsBp: await invoke('data:refs:list-by-branch', bp.id),
    historyS1: await invoke('data:entries:history:list', s1.id),
    refsS1: await invoke('data:refs:list-by-entry', s1.id),
    attachmentsS1: await invoke('data:attachments:list', s1.id),
    readS1: await invoke('data:attachments:bytes', s1Stored.sha256),
    readS2: await invoke('data:attachments:bytes', s2Stored.sha256)
  }
  const after = {
    s1: entries.get(s1.id),
    s1History: safe(() => entries.listHistory(s1.id)),
    s1Attachments: safe(() => attachments.listByEntry(s1.id)),
    s1Refs: safe(() => refs.listByEntry(s1.id)),
    s1Stat: weights.get('entry', s1.id),
    rs1: refs.get(rs1.id),
    refsBpIds: safe(() => refs.listByBranch(bp.id).map((ref) => ref.id).sort()),
    s2: entries.get(s2.id),
    s2History: safe(() => entries.listHistory(s2.id)),
    s2Attachments: safe(() => attachments.listByEntry(s2.id)),
    s2Refs: safe(() => refs.listByEntry(s2.id).map((ref) => ({ id: ref.id, weightManual: ref.weightManual, note: ref.note })))
  }

  const secrets = [
    s1.id, s1.title, s1.bodyMd, s1Created.title, s1Created.bodyMd, '仅测试敏感字段甲-绝密', '仅测试敏感字段甲-初稿', s1Stored.sha256, s1Attachment.filename, rs1.id, rs1.note, s1HistoryId, s1Attachment.id,
    s2.id, s2.title, s2.bodyMd, s2Created.title, s2Created.bodyMd, '仅测试敏感字段乙-绝密', '仅测试敏感字段乙-初稿', s2Stored.sha256, s2Attachment.filename, rs2.id, rs2.note, s2HistoryId, s2Attachment.id,
    s0.id, s0.title, s0.bodyMd, '仅测试混合敏感字段丙',
    sd.id, sd.title, sd.bodyMd,
    sLimit.id, sLimit.title, sLimit.bodyMd, '仅测试限量敏感字段'
  ]

  writeFileSync(output, JSON.stringify({
    ids: {
      roleId: role.id, bp: bp.id, bm: bm.id, bs: bs.id, bd: bd.id, bl: bl.id,
      p1: p1.id, p2: p2.id, m1: m1.id, s0: s0.id, sd: sd.id, s1: s1.id, s2: s2.id, sLimit: sLimit.id,
      rp1: rp1.id, rp2: rp2.id, rs1: rs1.id, rs2: rs2.id,
      p1Attachment: p1Attachment.id, s1Attachment: s1Attachment.id, s2Attachment: s2Attachment.id,
      s1History: s1HistoryId, s2History: s2HistoryId
    },
    shas: { p1: p1Stored.sha256, s1: s1Stored.sha256, s2: s2Stored.sha256 },
    publicAttachmentBase64: Buffer.from(p1Bytes).toString('base64'),
    s1AttachmentBase64: Buffer.from(s1Bytes).toString('base64'),
    s2AttachmentBase64: Buffer.from(s2Bytes).toString('base64'),
    baseline, after, unlockedOne, lockedOne, allowed, denied, restoredOne, lockedTwo, deniedTwo, restoredTwo, secrets
  }))
  database.close()
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
