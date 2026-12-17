import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const electron = fileURLToPath(new URL('../node_modules/electron/dist/electron.exe', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 's23b-list-ipc-'))
const resultFile = join(temporary, 'result.json')
const env = { ...process.env, ELECTRON_USER_DATA: temporary }
delete env.ELECTRON_RUN_AS_NODE

const ENTRY_ERROR = '条目不可用；保险库锁定时请先解锁'
const ATTACH_ERROR = '附件不可用；保险库锁定时请先解锁'
const sorted = (list) => [...list].sort()

try {
  const run = spawnSync(electron, ['scripts/fixtures/s23b-list-ipc.cjs', '--no-sandbox', `--user-data-dir=${temporary}`, `--result=${resultFile}`], { cwd: root, env, encoding: 'utf8', timeout: 120000 })
  if (run.status !== 0) throw new Error(`Electron IPC fixture failed: ${run.stderr || run.stdout}`)
  const r = JSON.parse(readFileSync(resultFile, 'utf8'))
  const ids = r.ids
  const ok = (response, label) => {
    assert.ok(response && response.ok === true, `${label}: expected success, got ${JSON.stringify(response)}`)
    return response.value
  }
  const idsOf = (items) => items.map((item) => item.id).sort()
  const refIdsOf = (items) => items.map((item) => item.refId).sort()
  const entryOf = (items, id) => items.find((item) => item.id === id)
  const visible = (entry) => entry.security === 'public' || entry.security === 'shared'
  const assertEntry = (entry, expected, label) => {
    assert.ok(entry, `${label}: missing entry`)
    assert.equal(entry.title, expected.title, `${label}: title`)
    assert.equal(entry.bodyMd, expected.body, `${label}: bodyMd`)
    assert.equal(entry.security, expected.security, `${label}: security`)
    assert.notEqual(entry.locked, true, `${label}: must not be a locked placeholder`)
    if (expected.field !== undefined) assert.equal(entry.fields?.secret, expected.field, `${label}: secret field`)
  }
  const assertRef = (refs, refId, expected, label) => {
    const item = refs.find((candidate) => candidate.refId === refId)
    assert.ok(item, `${label}: missing side item`)
    assert.equal(item.note, expected.note, `${label}: note`)
    assert.equal(item.weight, expected.weight, `${label}: weight`)
    assertEntry(item.entry, expected.entry, `${label}: entry`)
  }
  const P1 = { title: '公开标题甲-可见', body: '公开正文甲-可见', security: 'public' }
  const P2 = { title: '共享标题乙-可见', body: '共享正文乙-可见', security: 'shared' }
  const M1 = { title: '混合公开标题丙', body: '混合公开正文丙', security: 'public' }
  const S0 = { title: '仅测试混合敏感标题丙', body: '仅测试混合敏感正文丙', security: 'encrypted', field: '仅测试混合敏感字段丙' }
  const S1 = { title: '仅测试敏感标题甲-绝密', body: '仅测试敏感正文甲-绝密', security: 'encrypted', field: '仅测试敏感字段甲-绝密' }
  const S2 = { title: '仅测试敏感标题乙-绝密', body: '仅测试敏感正文乙-绝密', security: 'strict', field: '仅测试敏感字段乙-绝密' }
  const RS1 = { note: '仅测试敏感旁支备注甲', weight: 0.37, entry: S1 }
  const RS2 = { note: '仅测试敏感旁支备注乙', weight: 0.61, entry: S2 }
  const RP1 = { note: '仅测试可见旁支备注甲', weight: 0.25, entry: P1 }
  const RP2 = { note: '仅测试可见旁支备注乙', weight: 0.42, entry: P2 }

  // 解锁态：可见与敏感内容均完整可读。
  const uBp = ok(r.unlockedOne.listBp, 'unlocked list Bp')
  assert.equal(uBp.hasLocked, false, 'unlocked Bp hasLocked')
  assert.deepEqual(idsOf(uBp.items), sorted([ids.p1, ids.p2]))
  assertEntry(entryOf(uBp.items, ids.p1), P1, 'unlocked P1')
  assertEntry(entryOf(uBp.items, ids.p2), P2, 'unlocked P2')
  const uBm = ok(r.unlockedOne.listBm, 'unlocked list Bm')
  assert.equal(uBm.hasLocked, false, 'unlocked Bm hasLocked')
  assert.deepEqual(idsOf(uBm.items), sorted([ids.m1, ids.s0]))
  assertEntry(entryOf(uBm.items, ids.m1), M1, 'unlocked M1')
  assertEntry(entryOf(uBm.items, ids.s0), S0, 'unlocked S0')
  const uBs = ok(r.unlockedOne.listBs, 'unlocked list Bs')
  assert.equal(uBs.hasLocked, false, 'unlocked Bs hasLocked')
  assert.deepEqual(idsOf(uBs.items), [ids.s1])
  assertEntry(entryOf(uBs.items, ids.s1), S1, 'unlocked S1')
  assert.deepEqual(ok(r.unlockedOne.listBd, 'unlocked list Bd'), { items: [], hasLocked: false })
  const uRefs = ok(r.unlockedOne.refsBp, 'unlocked refs Bp')
  assert.equal(uRefs.hasLocked, false, 'unlocked refs Bp hasLocked')
  assert.deepEqual(refIdsOf(uRefs.items), sorted([ids.rp1, ids.rp2, ids.rs1]))
  assertRef(uRefs.items, ids.rs1, RS1, 'unlocked ref S1')
  assertRef(uRefs.items, ids.rp2, RP2, 'unlocked ref P2')
  const uHistory = ok(r.unlockedOne.historyS1, 'unlocked history S1')
  assert.equal(uHistory.length, 1, 'unlocked S1 history count')
  assert.equal(uHistory[0].id, ids.s1History)
  assert.equal(uHistory[0].title, '仅测试敏感标题甲-初稿')
  assert.equal(uHistory[0].bodyMd, '仅测试敏感正文甲-初稿')
  assert.notEqual(uHistory[0].locked, true, 'unlocked S1 history readable')
  const uRefsS1 = ok(r.unlockedOne.refsS1, 'unlocked refs S1')
  assert.equal(uRefsS1.length, 1)
  assert.equal(uRefsS1[0].id, ids.rs1)
  assert.equal(uRefsS1[0].note, RS1.note)
  assert.equal(uRefsS1[0].weightManual, 0.37)
  assert.equal(uRefsS1[0].branchId, ids.bp)
  const uAttS1 = ok(r.unlockedOne.attachmentsS1, 'unlocked attachments S1')
  assert.equal(uAttS1.length, 1)
  assert.equal(uAttS1[0].id, ids.s1Attachment)
  assert.equal(uAttS1[0].sha256, r.shas.s1)
  assert.deepEqual(ok(r.unlockedOne.readS1, 'unlocked read S1 attachment'), { bytesBase64: r.s1AttachmentBase64 })

  // 锁定态（一条敏感）：列表与旁支只剩可见项和布尔占位。
  const lBp = ok(r.lockedOne.listBp, 'locked list Bp')
  assert.equal(lBp.hasLocked, false, 'visible-only branch must not set hasLocked')
  assert.deepEqual(idsOf(lBp.items), sorted([ids.p1, ids.p2]))
  assertEntry(entryOf(lBp.items, ids.p1), P1, 'locked visible P1')
  assertEntry(entryOf(lBp.items, ids.p2), P2, 'locked visible P2')
  const lBm = ok(r.lockedOne.listBm, 'locked list Bm')
  assert.equal(lBm.hasLocked, true, 'mixed branch must flag locked content')
  assert.deepEqual(idsOf(lBm.items), [ids.m1], 'mixed branch shows only its visible entry')
  assert.ok(lBm.items.every(visible), 'mixed branch items must all be visible entries')
  assertEntry(entryOf(lBm.items, ids.m1), M1, 'locked M1')
  const lBs = ok(r.lockedOne.listBs, 'locked list Bs')
  assert.deepEqual(lBs, { items: [], hasLocked: true }, 'sensitive branch is one anonymous placeholder')
  const lBd = ok(r.lockedOne.listBd, 'locked list Bd')
  assert.deepEqual(lBd, { items: [], hasLocked: false }, 'soft-deleted sensitive entry must not set hasLocked')
  const lBl = ok(r.lockedOne.listBl, 'locked list Bl with limit')
  assert.equal(lBl.hasLocked, true, 'limited mixed branch flags locked content')
  assert.equal(lBl.items.length, 100, 'visibility filter must run in SQL before LIMIT')
  assert.ok(lBl.items.every(visible), 'limited branch contains only visible entries')
  assert.ok(lBl.items.every((entry) => entry.title.startsWith('限量可见条目-')), 'all 100 visible entries survive the limit')
  assert.ok(!lBl.items.some((entry) => entry.id === ids.sLimit), 'sensitive entry must not displace visible rows')
  const lRefs = ok(r.lockedOne.refsBp, 'locked refs Bp')
  assert.equal(lRefs.hasLocked, true, 'locked refs must flag sensitive side items')
  assert.deepEqual(refIdsOf(lRefs.items), sorted([ids.rp1, ids.rp2]), 'locked refs contain only visible side items')
  assert.ok(lRefs.items.every((item) => item.entry && visible(item.entry)), 'locked ref entries must all be visible')
  assertRef(lRefs.items, ids.rp1, RP1, 'locked visible ref P1')
  assertRef(lRefs.items, ids.rp2, RP2, 'locked visible ref P2')

  // 锁定态下公开条目与附件仍可正常读取。
  const allowedHistory = ok(r.allowed.historyP1, 'locked history P1')
  assert.ok(allowedHistory.length >= 1, 'locked public history still available')
  assert.equal(allowedHistory[0].entryId, ids.p1)
  assert.equal(allowedHistory[0].title, '公开标题甲-初稿')
  assert.notEqual(allowedHistory[0].locked, true)
  const allowedAttachments = ok(r.allowed.attachmentsP1, 'locked attachments P1')
  assert.equal(allowedAttachments.length, 1)
  assert.equal(allowedAttachments[0].id, ids.p1Attachment)
  assert.equal(allowedAttachments[0].sha256, r.shas.p1)
  assert.deepEqual(ok(r.allowed.readP1, 'locked read P1 attachment'), { bytesBase64: r.publicAttachmentBase64 }, 'public attachment bytes survive lock')
  const allowedRefs = ok(r.allowed.refsP1, 'locked refs P1')
  assert.equal(allowedRefs.length, 1)
  assert.equal(allowedRefs[0].id, ids.rp1)
  assert.equal(allowedRefs[0].note, RP1.note)
  assert.equal(allowedRefs[0].branchId, ids.bp)
  assert.equal(allowedRefs[0].weightManual, 0.25)

  // 已知 ID 旁路：全部拒绝，统一可读中文文案，无敏感值。
  const entryDenied = ['historyList', 'historyRestore', 'attachmentsList', 'attachmentsAdd', 'touchVisit', 'refsAdd', 'refsList', 'refsRemove', 'refsSetWeight', 'update', 'remove']
  for (const key of entryDenied) {
    const response = r.denied[key]
    assert.equal(response?.ok, false, `locked ${key} must be rejected`)
    assert.equal(response.error, ENTRY_ERROR, `locked ${key} must use the uniform entry guard message`)
    assert.match(response.error, /[\u4e00-\u9fff]/, `locked ${key} error must be readable Chinese`)
  }
  assert.equal(r.denied.attachmentsRead?.ok, false, 'locked sensitive attachment bytes must be rejected')
  assert.equal(r.denied.attachmentsRead.error, ATTACH_ERROR, 'locked attachment bytes guard message')
  assert.equal(r.deniedTwo.readS2Attachment?.ok, false, 'locked strict attachment bytes must be rejected')
  assert.equal(r.deniedTwo.readS2Attachment.error, ATTACH_ERROR)
  assert.equal(r.deniedTwo.historyS2?.ok, false, 'locked strict history must be rejected')
  assert.equal(r.deniedTwo.historyS2.error, ENTRY_ERROR)
  for (const [group, responses] of [['denied', r.denied], ['deniedTwo', r.deniedTwo]]) {
    for (const [key, response] of Object.entries(responses)) {
      assert.equal(response.ok, false, `${group}.${key} must stay rejected`)
      assert.match(response.error, /[\u4e00-\u9fff]/, `${group}.${key} error must be Chinese`)
      for (const token of r.secrets) assert.ok(!response.error.includes(token), `${group}.${key} error leaked sensitive token`)
      assert.ok(!response.error.includes('sbenc:v1:'), `${group}.${key} error leaked ciphertext`)
    }
  }

  // 锁定响应（包括被拒调用的返回、错误）不得出现任何敏感 id/标题/正文/字段/备注/refId/附件指纹。
  const lockedOutputs = { lockedOne: r.lockedOne, lockedTwo: r.lockedTwo, allowed: r.allowed, denied: r.denied, deniedTwo: r.deniedTwo }
  for (const [name, output] of Object.entries(lockedOutputs)) {
    const text = JSON.stringify(output)
    assert.ok(!text.includes('sbenc:v1:'), `${name}: locked output leaked ciphertext`)
    for (const token of r.secrets) assert.ok(!text.includes(token), `${name}: locked output leaked sensitive token ${token}`)
  }

  // 一条与两条敏感条目/旁支时，锁定响应必须完全一致。
  assert.deepEqual(r.lockedTwo.listBs, r.lockedOne.listBs, 'one vs two sensitive entries must serialize identically')
  assert.deepEqual(r.lockedTwo.refsBp, r.lockedOne.refsBp, 'one vs two sensitive side refs must serialize identically')
  assert.deepEqual(r.lockedTwo.listBp, r.lockedOne.listBp, 'visible branch locked list stable across one/two')
  assert.deepEqual(r.lockedTwo.listBm, r.lockedOne.listBm, 'mixed branch locked list stable across one/two')

  // 第一次解锁恢复 S1；之后写入 S2 再锁定。
  const roBp = ok(r.restoredOne.listBp, 'restored-one list Bp')
  assert.equal(roBp.hasLocked, false)
  assert.deepEqual(idsOf(roBp.items), sorted([ids.p1, ids.p2]))
  const roBm = ok(r.restoredOne.listBm, 'restored-one list Bm')
  assert.equal(roBm.hasLocked, false)
  assert.deepEqual(idsOf(roBm.items), sorted([ids.m1, ids.s0]))
  assertEntry(entryOf(roBm.items, ids.s0), S0, 'restored-one S0')
  const roBs = ok(r.restoredOne.listBs, 'restored-one list Bs')
  assert.equal(roBs.hasLocked, false)
  assert.deepEqual(idsOf(roBs.items), [ids.s1])
  assertEntry(entryOf(roBs.items, ids.s1), S1, 'restored-one S1')
  const roRefs = ok(r.restoredOne.refsBp, 'restored-one refs Bp')
  assert.equal(roRefs.hasLocked, false)
  assert.deepEqual(refIdsOf(roRefs.items), sorted([ids.rp1, ids.rp2, ids.rs1]))
  assertRef(roRefs.items, ids.rs1, RS1, 'restored-one ref S1')

  // 最终解锁：全部恢复，S2（strict）可读，附件字节可读。
  const rtBp = ok(r.restoredTwo.listBp, 'restored-two list Bp')
  assert.equal(rtBp.hasLocked, false)
  assert.deepEqual(idsOf(rtBp.items), sorted([ids.p1, ids.p2]))
  const rtBm = ok(r.restoredTwo.listBm, 'restored-two list Bm')
  assert.equal(rtBm.hasLocked, false)
  assert.deepEqual(idsOf(rtBm.items), sorted([ids.m1, ids.s0]))
  assertEntry(entryOf(rtBm.items, ids.s0), S0, 'restored-two S0')
  const rtBs = ok(r.restoredTwo.listBs, 'restored-two list Bs')
  assert.equal(rtBs.hasLocked, false)
  assert.deepEqual(idsOf(rtBs.items), sorted([ids.s1, ids.s2]))
  assertEntry(entryOf(rtBs.items, ids.s1), S1, 'restored-two S1')
  assertEntry(entryOf(rtBs.items, ids.s2), S2, 'restored-two S2')
  assert.deepEqual(ok(r.restoredTwo.listBd, 'restored-two list Bd'), { items: [], hasLocked: false })
  const rtRefs = ok(r.restoredTwo.refsBp, 'restored-two refs Bp')
  assert.equal(rtRefs.hasLocked, false)
  assert.deepEqual(refIdsOf(rtRefs.items), sorted([ids.rp1, ids.rp2, ids.rs1, ids.rs2]))
  assertRef(rtRefs.items, ids.rs1, RS1, 'restored-two ref S1')
  assertRef(rtRefs.items, ids.rs2, RS2, 'restored-two ref S2')
  assertRef(rtRefs.items, ids.rp1, RP1, 'restored-two ref P1')
  assertRef(rtRefs.items, ids.rp2, RP2, 'restored-two ref P2')
  const rtHistS1 = ok(r.restoredTwo.historyS1, 'restored-two history S1')
  assert.equal(rtHistS1.length, 1)
  assert.equal(rtHistS1[0].id, ids.s1History)
  assert.equal(rtHistS1[0].title, '仅测试敏感标题甲-初稿')
  assert.notEqual(rtHistS1[0].locked, true)
  const rtRefsS1 = ok(r.restoredTwo.refsS1, 'restored-two refs S1')
  assert.equal(rtRefsS1.length, 1)
  assert.equal(rtRefsS1[0].id, ids.rs1)
  assert.equal(rtRefsS1[0].note, RS1.note)
  const rtAttS1 = ok(r.restoredTwo.attachmentsS1, 'restored-two attachments S1')
  assert.equal(rtAttS1.length, 1)
  assert.equal(rtAttS1[0].id, ids.s1Attachment)
  assert.equal(rtAttS1[0].sha256, r.shas.s1)
  assert.deepEqual(ok(r.restoredTwo.readS1, 'restored-two read S1 attachment'), { bytesBase64: r.s1AttachmentBase64 })
  assert.deepEqual(ok(r.restoredTwo.readS2, 'restored-two read S2 attachment'), { bytesBase64: r.s2AttachmentBase64 })

  // 拒绝调用后数据无副作用：S1/历史/附件/旁支/权重逐项与锁定前深比较。
  const after = r.after
  const base = r.baseline
  assert.ok(after.s1, 'S1 must still exist after all locked-state bypass attempts')
  assert.equal(after.s1.title, base.s1Title, 'S1 title unchanged by locked update attempt')
  assert.equal(after.s1.bodyMd, base.s1Body, 'S1 body unchanged by locked update attempt')
  assert.equal(after.s1.fields.secret, '仅测试敏感字段甲-绝密', 'S1 field unchanged by locked update attempt')
  assert.deepEqual(after.s1History, base.s1History, 'S1 history unchanged after locked history restore attempt')
  assert.deepEqual(after.s1Attachments, base.s1Attachments, 'S1 attachments unchanged after locked add attempt')
  assert.deepEqual(after.s1Refs, base.s1Refs, 'S1 refs unchanged after locked add/remove/weight attempts')
  assert.deepEqual(after.s1Stat, base.s1Stat, 'S1 weight stat unchanged after locked touchVisit/ref attempts')
  assert.deepEqual(after.rs1, base.rs1, 'S1 ref row unchanged after locked remove/setWeight attempts')
  assert.equal(after.rs1.weightManual, 0.37, 'S1 ref manual weight unchanged')
  assert.equal(after.s1Attachments.length, 1, 'no attachment was added while locked')
  assert.equal(after.s1Attachments[0].id, ids.s1Attachment)
  assert.equal(after.s1History.length, 1, 'no history row was added or removed while locked')
  assert.deepEqual(after.s1Refs.map((ref) => ref.id), [ids.rs1], 'no ref was added to S1 while locked')
  assert.deepEqual(after.refsBpIds, sorted([ids.rp1, ids.rp2, ids.rs1, ids.rs2]), 'branch Bp refs unchanged after locked attempts')
  assert.ok(after.s2, 'S2 must still exist after strict-state bypass attempts')
  assert.equal(after.s2.title, S2.title)
  assert.equal(after.s2.bodyMd, S2.body)
  assert.equal(after.s2.security, 'strict')
  assert.equal(after.s2.fields.secret, S2.field)
  assert.equal(after.s2History.length, 1)
  assert.equal(after.s2History[0].id, ids.s2History)
  assert.equal(after.s2Attachments.length, 1)
  assert.equal(after.s2Attachments[0].id, ids.s2Attachment)
  assert.deepEqual(after.s2Refs, [{ id: ids.rs2, weightManual: 0.61, note: RS2.note }])

  console.log('PASS S23B list/side/detail locked IPC: unlocked restores public/shared/encrypted/strict; one/two sensitive responses identical; visible-only + hasLocked + SQL-before-LIMIT; 12 S1 known-ID bypasses + 2 S2 bypasses rejected in Chinese with zero side effects; public history/attachments/bytes/refs readable while locked')
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
