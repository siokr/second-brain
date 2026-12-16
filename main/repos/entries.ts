import { randomUUID } from 'node:crypto'
import {
  SECURITY_RANK,
  isSensitiveLevel,
  type Entry,
  type EntryHistory,
  type FieldValue,
  type SecurityLevel
} from '../../shared/domain'
import type { Database } from '../db/database'
import { camelize, camelizeAll, toParams } from '../db/rows'
import { isSealed } from '../crypto/box'
import { VaultError } from '../crypto/errors'
import type { WeightRepo } from './weights'
import { findActiveBranch } from './branches'
import { parseMoveFields } from './entry-fields'
import { ENTRY_FIELD_BODY, ENTRY_FIELD_TITLE, type EntryFieldCrypto } from './crypto'
import {
  entryCountByBranch,
  entryCountsByBranches,
  entryRolesByIds,
  entryRowsByBranch,
  entryRowsByBranches,
  entryRowsByIds
} from './entry-batch'

export interface CreateEntryInput {
  primaryBranchId: string
  title: string
  bodyMd?: string
  templateId?: string | null
  fields?: Record<string, FieldValue>
  roleIds?: string[]
  security?: SecurityLevel
}

export interface UpdateEntryInput {
  primaryBranchId?: string
  title?: string
  bodyMd?: string
  templateId?: string | null
  fields?: Record<string, FieldValue>
  roleIds?: string[]
  security?: SecurityLevel
}

export interface EntryRepo {
  create(input: CreateEntryInput): Entry
  get(id: string): Entry | null
  getMany(ids: readonly string[]): Entry[]
  listByBranch(branchId: string, options?: { limit?: number; offset?: number; visibleOnly?: boolean }): Entry[]
  listByBranches(branchIds: readonly string[]): Entry[]
  /** 某个角色下的条目数（U20，必须走 COUNT(*)）。 */
  countByRole(roleId: string, visibleOnly?: boolean): number
  /** 某个分支下的条目总数（S12 图节点标注，必须走 COUNT(*)）。 */
  countByBranch(branchId: string, visibleOnly?: boolean): number
  countByBranches(branchIds: readonly string[], visibleOnly?: boolean): Map<string, number>
  listHistory(entryId: string): EntryHistory[]
  restoreHistory(entryId: string, historyId: string): Entry
  update(id: string, patch: UpdateEntryInput): Entry
  softDelete(id: string): void
}

type EntryRow = Omit<Entry, 'fields' | 'roleIds'> & { fields: string }
type EntryHistoryRow = Omit<EntryHistory, 'fields'> & { fields: string }

function parseFields(raw: string): Record<string, FieldValue> {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, FieldValue>
    }
  } catch {
    /* 损坏的 JSON 按空字段处理，不炸整页 */
  }
  return {}
}

export function createEntryRepo(
  db: Database,
  now: () => number,
  weights: WeightRepo,
  /** 不传 = 不加密（S1～S7 的既有行为，测试与演示用） */
  crypto?: EntryFieldCrypto
): EntryRepo {
  function rolesOf(entryId: string): string[] {
    return db
      .prepare('SELECT role_id AS roleId FROM entry_role WHERE entry_id = :entryId')
      .all<{ roleId: string }>({ entryId })
      .map((row) => row.roleId)
  }

  function requireCrypto(): EntryFieldCrypto {
    if (!crypto) throw new VaultError('NO_KEY', '这个条目处于加密分支，但没有可用的加密层。')
    return crypto
  }

  /* ── 读：密文解开、明文原样、锁定置空 ───────────────────
   * 逐字段判断而不是看 security：库里「明文/密文共存」是迁移期的正常状态
   * （S8.1 定的前缀分流），靠前缀判断比靠 security 判断更准——
   * 一条 security=encrypted 但还没迁移的旧条目，内容仍是明文。
   */
  function hydrate(row: EntryRow, knownRoleIds?: string[]): Entry {
    const branchId = row.primaryBranchId
    const entryId = row.id
    const roleIds = knownRoleIds ?? rolesOf(entryId)

    let title = row.title
    let bodyMd = row.bodyMd
    let locked = false

    /* 解不开时**不让整页失败**。
     *
     * crypto.open 返回 null 表示「锁着」；但实现也可能抛 DECRYPT_FAILED
     * （比如某个字段的密文被别人挪到了这里，AAD 对不上）。
     * 两者的用户结果是一样的：这条内容读不出来。
     * 所以统一按 locked 处理，让列表照常显示、只有这一条变占位——
     * 而不是一条坏数据把整个分支打成白屏。
     *
     * 界面据此可以区分：锁定状态下 locked=true 显示「▣ 已加密」；
     * 已解锁却 locked=true 说明这条内容损坏，应显示「无法读取」。 */
    const openSafely = <T>(fn: () => T | null): T | null => {
      try {
        return fn()
      } catch {
        return null
      }
    }

    if (crypto) {
      const openedTitle = openSafely(() => crypto.open(branchId, entryId, ENTRY_FIELD_TITLE, row.title))
      if (openedTitle === null) locked = true
      else title = openedTitle

      const openedBody = openSafely(() => crypto.open(branchId, entryId, ENTRY_FIELD_BODY, row.bodyMd))
      if (openedBody === null) locked = true
      else bodyMd = openedBody
    }

    const rawFields = parseFields(row.fields)
    const fields: Record<string, FieldValue> = {}
    for (const [key, stored] of Object.entries(rawFields)) {
      if (!crypto) {
        fields[key] = stored
        continue
      }
      try {
        const opened = crypto.openValue(branchId, entryId, key, stored)
        if (opened === undefined) locked = true
        else fields[key] = opened
      } catch {
        locked = true
      }
    }

    /* 锁定时把内容一律清空：密文不能漏给渲染进程，
     * 否则任何一个忘了判断 locked 的地方都会把 `sbenc:v1:…` 显示成人话。 */
    if (locked) {
      return { ...row, title: '', bodyMd: '', fields: {}, roleIds, locked: true }
    }
    return { ...row, title, bodyMd, fields, roleIds }
  }

  function hydrateMany(rows: EntryRow[]): Entry[] {
    const roles = entryRolesByIds(db, rows.map((row) => row.id))
    return rows.map((row) => hydrate(row, roles.get(row.id) ?? []))
  }

  function get(id: string): Entry | null {
    const row = db.prepare('SELECT * FROM entry WHERE id = :id AND deleted_at IS NULL').get({ id })
    const mapped = camelize<EntryRow>(row)
    if (!mapped) return null
    return hydrate(mapped)
  }

  function getRaw(id: string): EntryRow | null {
    const row = db.prepare('SELECT * FROM entry WHERE id = :id AND deleted_at IS NULL').get({ id })
    return camelize<EntryRow>(row)
  }

  function sameFields(a: Record<string, FieldValue>, b: Record<string, FieldValue>): boolean {
    const left = Object.entries(a).sort(([x], [y]) => x.localeCompare(y))
    const right = Object.entries(b).sort(([x], [y]) => x.localeCompare(y))
    return JSON.stringify(left) === JSON.stringify(right)
  }

  function historyChanged(current: Entry, patch: UpdateEntryInput): boolean {
    if (patch.title !== undefined && patch.title !== current.title) return true
    if (patch.bodyMd !== undefined && patch.bodyMd !== current.bodyMd) return true
    if (patch.templateId !== undefined && patch.templateId !== current.templateId) return true
    if (patch.fields !== undefined && !sameFields(patch.fields, current.fields)) return true
    return false
  }

  function insertHistory(current: EntryRow, ts: number): void {
    db.prepare(
      `INSERT INTO entry_history (id, entry_id, title, body_md, template_id, fields, created_at)
       VALUES (:id, :entryId, :title, :bodyMd, :templateId, :fields, :createdAt)`
    ).run(
      toParams({
        id: randomUUID(),
        entryId: current.id,
        title: current.title,
        bodyMd: current.bodyMd,
        templateId: current.templateId,
        fields: current.fields,
        createdAt: ts
      })
    )
  }

  function hydrateHistory(row: EntryHistoryRow, branchId: string): EntryHistory {
    let title = row.title
    let bodyMd = row.bodyMd
    let locked = false
    if (crypto) {
      try {
        const opened = crypto.open(branchId, row.entryId, ENTRY_FIELD_TITLE, row.title)
        if (opened === null) locked = true
        else title = opened
      } catch {
        locked = true
      }
      try {
        const opened = crypto.open(branchId, row.entryId, ENTRY_FIELD_BODY, row.bodyMd)
        if (opened === null) locked = true
        else bodyMd = opened
      } catch {
        locked = true
      }
    }

    const fields: Record<string, FieldValue> = {}
    for (const [key, stored] of Object.entries(parseFields(row.fields))) {
      if (!crypto) {
        fields[key] = stored
        continue
      }
      try {
        const opened = crypto.openValue(branchId, row.entryId, key, stored)
        if (opened === undefined) locked = true
        else fields[key] = opened
      } catch {
        locked = true
      }
    }
    return locked
      ? { ...row, title: '', bodyMd: '', fields: {}, locked: true }
      : { ...row, title, bodyMd, fields }
  }

  function setRoles(entryId: string, roleIds: string[]): void {
    db.prepare('DELETE FROM entry_role WHERE entry_id = :entryId').run({ entryId })
    const ts = now()
    for (const roleId of roleIds) {
      db.prepare('INSERT INTO entry_role (entry_id, role_id, created_at) VALUES (:entryId, :roleId, :ts)').run({
        entryId,
        roleId,
        ts
      })
    }
  }

  function assertSecurity(branchSecurity: SecurityLevel, security: SecurityLevel): void {
    if (SECURITY_RANK[security] < SECURITY_RANK[branchSecurity]) {
      throw new Error(`entry security ${security} is more open than its branch ${branchSecurity}`)
    }
  }

  /* ── 写：只密封「该密封且还是明文」的值 ───────────────────
   * 四个象限都要覆盖，缺一个就会静默丢数据：
   *
   *   patch 有值 + 该加密   → 密封新值
   *   patch 有值 + 不加密   → 明文写入
   *   patch 没有 + 该加密   → 已是密文就留着；是明文就补密封
   *   patch 没有 + 不加密   → 已是密文要**解回明文**（降密级），否则成了一条
   *                            security=public 但内容是密文的怪条目
   *
   * 最后一种最危险：解不开（锁定）时不能静默写空，必须报错让用户先解锁。
   */
  function storedText(
    branchId: string,
    entryId: string,
    field: string,
    raw: string,
    patch: string | undefined,
    sensitive: boolean
  ): string {
    if (patch !== undefined) {
      if (!sensitive) return patch
      return requireCrypto().seal(branchId, entryId, field, patch)
    }

    if (!sensitive) {
      if (!isSealed(raw)) return raw
      // 降密级：把密文解回明文。锁定状态下必须拒绝，不能写空串
      const opened = requireCrypto().open(branchId, entryId, field, raw)
      if (opened === null) {
        throw new VaultError('NO_KEY', '要把密级改回公开，需要先解锁保险库。')
      }
      return opened
    }

    if (isSealed(raw)) return raw
    return requireCrypto().seal(branchId, entryId, field, raw)
  }

  /** `fields` 列的四个象限处理；返回要写库的 JSON 字符串 */
  function storedFields(
    branchId: string,
    entryId: string,
    rawFields: Record<string, FieldValue>,
    patch: Record<string, FieldValue> | undefined,
    sensitive: boolean
  ): string {
    const out: Record<string, FieldValue> = {}

    if (patch !== undefined) {
      for (const [key, value] of Object.entries(patch)) {
        out[key] = sensitive ? requireCrypto().sealValue(branchId, entryId, key, value) : value
      }
      return JSON.stringify(out)
    }

    for (const [key, stored] of Object.entries(rawFields)) {
      if (sensitive) {
        // 只有字符串才可能是密文（数字/布尔是没迁移过的明文）
        const alreadySealed = typeof stored === 'string' && isSealed(stored)
        out[key] = alreadySealed ? stored : requireCrypto().sealValue(branchId, entryId, key, stored)
        continue
      }
      if (typeof stored === 'string' && isSealed(stored)) {
        const opened = requireCrypto().openValue(branchId, entryId, key, stored)
        if (opened === undefined) {
          throw new VaultError('NO_KEY', '要把密级改回公开，需要先解锁保险库。')
        }
        out[key] = opened
        continue
      }
      out[key] = stored
    }
    return JSON.stringify(out)
  }

  const repo: EntryRepo = {
    create: (input) => db.transaction(() => {
      const branch = findActiveBranch(db, input.primaryBranchId)
      if (!branch) throw new Error(`branch not found: ${input.primaryBranchId}`)

      const security = input.security ?? branch.security
      assertSecurity(branch.security, security)

      const id = randomUUID()
      const ts = now()
      const roleIds = input.roleIds ?? []
      const sensitive = isSensitiveLevel(security)

      const title = sensitive
        ? requireCrypto().seal(input.primaryBranchId, id, ENTRY_FIELD_TITLE, input.title)
        : input.title
      const bodyMd = sensitive
        ? requireCrypto().seal(input.primaryBranchId, id, ENTRY_FIELD_BODY, input.bodyMd ?? '')
        : (input.bodyMd ?? '')
      const fieldsJson = sensitive
        ? storedFields(input.primaryBranchId, id, {}, input.fields ?? {}, true)
        : JSON.stringify(input.fields ?? {})

      db.prepare(
        `INSERT INTO entry (id, primary_branch_id, title, body_md, template_id, fields, security, created_at, updated_at)
         VALUES (:id, :primaryBranchId, :title, :bodyMd, :templateId, :fields, :security, :ts, :ts)`
      ).run(
        toParams({
          id,
          primaryBranchId: input.primaryBranchId,
          title,
          bodyMd,
          templateId: input.templateId ?? null,
          fields: fieldsJson,
          security,
          ts
        })
      )
      setRoles(id, roleIds)
      weights.addRefIn('branch', input.primaryBranchId, 1)
      return get(id) as Entry
    }),

    get,

    getMany(ids) {
      return hydrateMany(camelizeAll<EntryRow>(entryRowsByIds(db, ids)))
    },

    listByBranch(branchId, options) {
      const limit = options?.limit ?? 200
      const offset = options?.offset ?? 0
      return hydrateMany(camelizeAll<EntryRow>(entryRowsByBranch(db, branchId, limit, offset, options?.visibleOnly)))
    },

    listByBranches(branchIds) {
      return hydrateMany(camelizeAll<EntryRow>(entryRowsByBranches(db, branchIds)))
    },

    countByRole(roleId, visibleOnly = false) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n
             FROM entry_role er
             JOIN entry e ON e.id = er.entry_id
            WHERE er.role_id = :roleId AND e.deleted_at IS NULL
              AND (:visibleOnly = 0 OR e.security IN ('public', 'shared'))`
        )
        .get<{ n: number }>({ roleId, visibleOnly: visibleOnly ? 1 : 0 })
      return row ? Number(row.n) : 0
    },

    countByBranch(branchId, visibleOnly) {
      return entryCountByBranch(db, branchId, visibleOnly)
    },

    countByBranches(branchIds, visibleOnly) {
      return entryCountsByBranches(db, branchIds, visibleOnly)
    },

    listHistory(entryId) {
      const current = getRaw(entryId)
      if (!current) throw new Error(`entry not found: ${entryId}`)
      return camelizeAll<EntryHistoryRow>(
        db
          .prepare(
            `SELECT * FROM entry_history
              WHERE entry_id = :entryId
              ORDER BY created_at DESC, rowid DESC`
          )
          .all({ entryId })
      ).map((row) => hydrateHistory(row, current.primaryBranchId))
    },

    restoreHistory(entryId, historyId) {
      const current = getRaw(entryId)
      if (!current) throw new Error(`entry not found: ${entryId}`)
      const raw = camelize<EntryHistoryRow>(
        db
          .prepare('SELECT * FROM entry_history WHERE id = :historyId AND entry_id = :entryId')
          .get({ historyId, entryId })
      )
      if (!raw) throw new Error(`entry history not found: ${historyId}`)
      const history = hydrateHistory(raw, current.primaryBranchId)
      if (history.locked) throw new VaultError('NO_KEY', '查看或恢复加密历史前，需要先解锁保险库。')
      return repo.update(entryId, {
        title: history.title,
        bodyMd: history.bodyMd,
        templateId: history.templateId,
        fields: history.fields
      })
    },

    update: (id, patch) => db.transaction(() => {
      const current = getRaw(id)
      if (!current) throw new Error(`entry not found: ${id}`)

      const branchId = patch.primaryBranchId ?? current.primaryBranchId
      const moving = branchId !== current.primaryBranchId
      const branch = findActiveBranch(db, branchId)
      if (!branch) throw new Error(`branch not found: ${branchId}`)
      const source = moving ? findActiveBranch(db, current.primaryBranchId) : branch
      if (!source) throw new Error(`source branch not found: ${current.primaryBranchId}`)

      const security = patch.security ?? current.security
      assertSecurity(branch.security, security)
      const sensitive = isSensitiveLevel(security)
      if (moving) parseMoveFields(current.fields)
      if ((moving || security !== current.security) &&
          (isSensitiveLevel(current.security) || isSensitiveLevel(source.security)) &&
          !requireCrypto().isUnlocked()) {
        throw new VaultError('NO_KEY', '源分支尚未解锁，请先解锁保险库再移动或更改密级。')
      }
      const currentView = hydrate(current)
      if (moving && currentView.locked) throw new VaultError('NO_KEY', '源分支未解锁或条目内容损坏，请先解锁；仍失败时先备份数据库。')
      const keepHistory = historyChanged(currentView, patch)

      const title = storedText(branchId, id, ENTRY_FIELD_TITLE, current.title, moving ? patch.title ?? currentView.title : patch.title, sensitive)
      const bodyMd = storedText(branchId, id, ENTRY_FIELD_BODY, current.bodyMd, moving ? patch.bodyMd ?? currentView.bodyMd : patch.bodyMd, sensitive)
      const fieldsJson = storedFields(branchId, id, parseFields(current.fields), moving ? patch.fields ?? currentView.fields : patch.fields, sensitive)

      const ts = now()
      if (keepHistory) insertHistory(current, ts)
      if (moving) {
        const histories = camelizeAll<EntryHistoryRow>(
          db.prepare('SELECT * FROM entry_history WHERE entry_id = :entryId').all({ entryId: id })
        )
        for (const row of histories) {
          parseMoveFields(row.fields)
          const view = hydrateHistory(row, current.primaryBranchId)
          if (view.locked) throw new VaultError('NO_KEY', '源分支未解锁或历史内容损坏，请先解锁；仍失败时先备份数据库。')
          const historyTitle = storedText(branchId, id, ENTRY_FIELD_TITLE, row.title, view.title, sensitive)
          const historyBody = storedText(branchId, id, ENTRY_FIELD_BODY, row.bodyMd, view.bodyMd, sensitive)
          const historyFields = storedFields(branchId, id, {}, view.fields, sensitive)
          db.prepare('UPDATE entry_history SET title = :title, body_md = :bodyMd, fields = :fields WHERE id = :id')
            .run({ id: row.id, title: historyTitle, bodyMd: historyBody, fields: historyFields })
        }
        weights.addRefIn('branch', current.primaryBranchId, -1)
        weights.addRefIn('branch', branchId, 1)
      }
      db.prepare(
        `UPDATE entry
            SET primary_branch_id = :branchId, title = :title, body_md = :bodyMd, template_id = :templateId,
                fields = :fields, security = :security, updated_at = :ts
          WHERE id = :id`
      ).run(
        toParams({
          id,
          branchId,
          title,
          bodyMd,
          templateId: patch.templateId === undefined ? current.templateId : patch.templateId,
          fields: fieldsJson,
          security,
          ts
        })
      )
      if (patch.roleIds) setRoles(id, patch.roleIds)
      return get(id) as Entry
    }),

    softDelete: (id) => db.transaction(() => {
      const current = getRaw(id)
      if (!current) return
      const ts = now()
      db.prepare('UPDATE entry SET deleted_at = :ts, updated_at = :ts WHERE id = :id AND deleted_at IS NULL').run({
        id,
        ts
      })
      // 主路径移走，分支的"挂了多少条目"要跟着减；旁支引用各自在 ref 里维护
      weights.addRefIn('branch', current.primaryBranchId, -1)
    })
  }
  return repo
}
