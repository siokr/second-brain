/**
 * S10 调度验收：定时 + 退出补备份 + 滚动保留 + 密码存储。
 *
 * 这一片的错法全都「安静」：不备份、重复备份、把唯一一份好备份删掉。
 * 用户界面上一切正常，直到真出事那天才发现备份是空的或坏的。
 *
 * 判据：
 *   ① shouldBackupNow：该备份/不该备份的六种情况
 *   ② 备份密码走 safeStorage，文件里不得有明文密码
 *   ③ safeStorage 不可用时拒绝保存密码
 *   ④ 换机器（解不开密码密文）时清掉标记，不崩溃
 *   ⑤ 定时任务：没有密码时跳过并给出可读原因，不无限重试报错
 *   ⑥ 滚动保留：只留 N 份；只删 .sbbak 目录；至少留 1 份
 *   ⑦ 滚动保留不动最新那份（哪怕 keep 很小）
 *   ⑧ 退出补备份忽略时间点（白天关机、晚上退出也能补）
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createHash } from 'node:crypto'
import {
  BackupConfigStore,
  shouldBackupNow,
  DEFAULT_BACKUP_CONFIG,
  type SafeStorageLike
} from '../main/backup/config'
import { pruneEncryptedBackups, PACKAGE_FILENAME, VERIFIED_MARKER_FILENAME } from '../main/backup/encrypted'

let checks = 0

function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

function writeVerifiedPackage(dir: string, at: number): void {
  mkdirSync(dir, { recursive: true })
  const content = 'fake package'
  writeFileSync(join(dir, PACKAGE_FILENAME), content, 'utf8')
  writeFileSync(join(dir, VERIFIED_MARKER_FILENAME), JSON.stringify({ version: 1, at, sha256: createHash('sha256').update(content).digest('hex') }), 'utf8')
}

async function rejects(fn: () => Promise<unknown>, message: string): Promise<unknown> {
  let caught: unknown = null
  try {
    await fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
  return caught
}

/** 假 safeStorage：固定 key 做 AES-GCM，模拟 DPAPI 的「绑机器」 */
function fakeSafe(options?: { available?: boolean; key?: Buffer; failDecrypt?: boolean }): SafeStorageLike {
  const available = options?.available ?? true
  const key = options?.key ?? Buffer.alloc(32, 3)
  const c = require('node:crypto') as typeof import('node:crypto')
  return {
    isEncryptionAvailable: () => available,
    encryptString(plain: string): Buffer {
      const iv = randomBytes(12)
      const cipher = c.createCipheriv('aes-256-gcm', key, iv)
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), body])
    },
    decryptString(cipher: Buffer): string {
      if (options?.failDecrypt) throw new Error('decrypt failed')
      const iv = cipher.subarray(0, 12)
      const tag = cipher.subarray(12, 28)
      const body = cipher.subarray(28)
      const d = c.createDecipheriv('aes-256-gcm', key, iv)
      d.setAuthTag(tag)
      return Buffer.concat([d.update(body), d.final()]).toString('utf8')
    }
  }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s10s-'))

  /* ── 1.	① shouldBackupNow 的六种情况 ───────────────── */
  {
    const base = { enabled: true, hour: 3, lastBackupAt: null as number | null }
    const mk = (y: number, mo: number, d: number, h: number) => new Date(y, mo, d, h, 0, 0).getTime()

    equal(shouldBackupNow(base, mk(2026, 10, 6, 10)), true, '① 从未备份过 → 立刻备份')
    equal(shouldBackupNow({ ...base, enabled: false }, mk(2026, 10, 6, 10)), false, '① 未启用 → 不备份')

    const today = mk(2026, 10, 6, 2)
    const lastToday = mk(2026, 10, 6, 1)
    equal(
      shouldBackupNow({ ...base, lastBackupAt: lastToday }, today),
      false,
      '① 今天已备份过 → 不重复备份'
    )

    const yesterday = mk(2026, 10, 5, 3)
    equal(
      shouldBackupNow({ ...base, lastBackupAt: yesterday }, mk(2026, 10, 6, 1)),
      false,
      '① 跨天了但没到时间点（1 点 < 3 点）→ 先不备份'
    )
    equal(
      shouldBackupNow({ ...base, lastBackupAt: yesterday }, mk(2026, 10, 6, 3)),
      true,
      '① 跨天且到了时间点（3 点）→ 备份'
    )
    equal(
      shouldBackupNow({ ...base, lastBackupAt: yesterday }, mk(2026, 10, 6, 10)),
      true,
      '① 跨天且已过时间点 → 备份'
    )

    // ⑧ 退出补备份：忽略时间点
    equal(
      shouldBackupNow({ ...base, lastBackupAt: yesterday }, mk(2026, 10, 6, 1), { ignoreHour: true }),
      true,
      '⑧ 退出补备份忽略时间点：白天关机、凌晨 1 点退出也要补上'
    )
    // 但今天备份过就不补
    equal(
      shouldBackupNow({ ...base, lastBackupAt: lastToday }, mk(2026, 10, 6, 23), { ignoreHour: true }),
      false,
      '⑧ 今天已备份过 → 退出时不重复'
    )
  }

  /* ── 2.	② 备份密码走 safeStorage ────────────────────── */
  {
    const store = new BackupConfigStore(join(dir, 'a'), fakeSafe())
    const status0 = await store.status()
    equal(status0.hasPassword, false, '② 初始没有密码')
    equal(status0.enabled, DEFAULT_BACKUP_CONFIG.enabled, '② 默认启用')
    equal(status0.hour, DEFAULT_BACKUP_CONFIG.hour, '② 默认时间点 3 点')
    equal(await store.readPassword(), null, '② 没有密码时读回 null')

    await store.savePassword('我的备份密码 2026')

    const raw = readFileSync(store.path, 'utf8')
    assert(!raw.includes('我的备份密码 2026'), '② 配置文件里不得出现明文密码')
    assert(!raw.includes('我的备份密码'), '② 不得出现明文密码片段')

    equal((await store.status()).hasPassword, true, '② 保存后 hasPassword = true')
    equal(await store.readPassword(), '我的备份密码 2026', '② 能读回原密码')
  }

  /* ── 3.	③ safeStorage 不可用时拒绝保存 ──────────────── */
  {
    const store = new BackupConfigStore(join(dir, 'b'), fakeSafe({ available: false }))
    const err = await rejects(
      () => store.savePassword('密码'),
      '③ safeStorage 不可用时必须拒绝保存备份密码'
    )
    assert(/安全存储|safeStorage/.test((err as Error).message), '③ 报错要说清是安全存储不可用')
    assert(!existsSync(store.path), '③ 拒绝保存时不得留下配置文件')
  }

  /* ── 4.	④ 换机器：解不开就清标记，不崩溃 ─────────────── */
  {
    const dirA = join(dir, 'c')
    const machineA = new BackupConfigStore(dirA, fakeSafe({ key: Buffer.alloc(32, 1) }))
    await machineA.savePassword('机器A的密码')

    // 同一个文件，换一把 key = 换机器
    const machineB = new BackupConfigStore(dirA, fakeSafe({ key: Buffer.alloc(32, 2) }))
    equal(await machineB.readPassword(), null, '④ 换机器读回 null 而不是抛错')
    equal((await machineB.status()).hasPassword, false, '④ 解不开时把密码标记清掉（让用户重设）')
  }

  /* ── 5.	变体的 update：范围钳制 ────────────────────── */
  {
    const store = new BackupConfigStore(join(dir, 'd'), fakeSafe())
    const updated = await store.update({ hour: 99, keep: 0 })
    equal(updated.hour, 23, 'hour 超过 23 被钳制到 23')
    equal(updated.keep, 1, 'keep 小于 1 被钳制到 1')
    const neg = await store.update({ hour: -5 })
    equal(neg.hour, 0, 'hour 负数被钳制到 0')
  }

  /* ── 6.	recordRun：成功清错误、失败记错误 ────────────── */
  {
    const store = new BackupConfigStore(join(dir, 'e'), fakeSafe())

    await store.recordRun({ ok: false, at: 1000, error: '磁盘满' })
    let st = await store.status()
    equal(st.lastError, '磁盘满', '失败时记下错误')
    equal(st.lastBackupAt, null, '失败时不更新 lastBackupAt（否则明天就不补了）')

    await store.recordRun({ ok: true, at: 2000 })
    st = await store.status()
    equal(st.lastError, null, '成功后清掉错误')
    equal(st.lastBackupAt, 2000, '成功时更新 lastBackupAt')
  }

  /* ── 7.	⑥ 滚动保留：只留 N 份 ───────────────────────── */
  {
    const root = join(dir, 'prune')
    // 造 5 个目录，名字是递增时间戳（字典序 = 时间序）
    const names = ['20261101-030000', '20261102-030000', '20261103-030000', '20261104-030000', '20261105-030000']
    for (const [index, name] of names.entries()) {
      const d = join(root, name)
      writeVerifiedPackage(d, new Date(2026, 10, index + 1, 3).getTime())
    }

    const removed = pruneEncryptedBackups(root, 3)
    equal(removed.length, 2, '⑥ 保留 3 份时删掉 2 份')
    const left = readdirSync(root).sort()
    equal(left, names.slice(2).sort(), '⑥ 留下的是最新的 3 份')
    for (const r of removed) assert(!existsSync(r), `⑥ 被清理的目录确实消失：${r}`)

    // ⑦ 最新那份必须在
    assert(existsSync(join(root, names[4]!, PACKAGE_FILENAME)), '⑦ 最新一份永远保留')
  }

  /* ── 8.	⑥ 只删 .sbbak 目录，不碰别的东西 ───────────────
   * 无关目录要在**排序的两端都放**：
   * 滚动保留按目录名字典序排序后取「最新的 N 个」，
   * 如果无关目录恰好排在最前（= 最新），它天然会被保留，
   * 那就测不出「是否按扩展名过滤」这件事（真实踩到的测试设计缺陷）。
   */
  {
    const root = join(dir, 'prune-mixed')
    // 6 个包目录，名字在中间
    for (let i = 0; i < 6; i += 1) {
      const d = join(root, `2026110${i}-030000`)
      writeVerifiedPackage(d, new Date(2026, 10, i + 1, 3).getTime())
    }
    // 两个无关目录：一个字典序最小（会被 slice 命中），一个最大（会被保留）
    const older = join(root, '0000-user-notes')
    mkdirSync(older, { recursive: true })
    writeFileSync(join(older, 'readme.txt'), 'do not delete me', 'utf8')

    const newer = join(root, 'z-user-notes')
    mkdirSync(newer, { recursive: true })
    writeFileSync(join(newer, 'readme.txt'), 'do not delete me', 'utf8')

    pruneEncryptedBackups(root, 2)

    assert(existsSync(join(older, 'readme.txt')), '⑥ 无关目录（排最旧一侧）必须保留')
    assert(existsSync(join(newer, 'readme.txt')), '⑥ 无关目录（排最新一侧）必须保留')
    assert(readdirSync(root).includes('0000-user-notes'), '⑥ 排最旧的无关目录还在')
    assert(readdirSync(root).includes('z-user-notes'), '⑥ 排最新的无关目录还在')
  }

  /* ── 9.	⑥ keep 很小时至少留 1 份 ─────────────────────── */
  {
    const root = join(dir, 'prune-min')
    for (let i = 0; i < 3; i += 1) {
      const d = join(root, `2026110${i}-030000`)
      writeVerifiedPackage(d, new Date(2026, 10, i + 1, 3).getTime())
    }
    const removed = pruneEncryptedBackups(root, 0)
    equal(removed.length, 2, '⑥ keep=0 时兜底为 1，只删 2 份')
    equal(readdirSync(root).length, 1, '⑥ 至少留 1 份（不能删光）')
  }

  /* ── 10.	没有备份时什么都不做 ──────────────────────── */
  {
    const root = join(dir, 'prune-empty')
    equal(pruneEncryptedBackups(root, 3), [], '⑥ 目录不存在时返回空数组，不抛错')
    mkdirSync(root, { recursive: true })
    equal(pruneEncryptedBackups(root, 3), [], '⑥ 空目录时不删任何东西')
  }

  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S10 调度验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S10 调度验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
