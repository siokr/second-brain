import { randomUUID } from 'node:crypto'
import { SECURITY_RANK, type Branch, type SecurityLevel } from '../../shared/domain'
import type { ProposedBranchNode } from '../../shared/ai'
import type { BranchImpact } from '../../shared/ipc'
import type { Database } from '../db/database'
import { sqlInChunks } from './sql-batch'
import { camelize, camelizeAll, toParams } from '../db/rows'

export interface CreateBranchInput {
  roleId: string
  parentId?: string | null
  name: string
  templateId?: string | null
  /** 本分支自己的密级；不给则继承父分支 */
  securityOverride?: SecurityLevel | null
  sort?: number
}

export interface UpdateBranchInput {
  name?: string
  templateId?: string | null
  securityOverride?: SecurityLevel | null
  sort?: number
}

/** 一棵树：根节点按数组顺序排，子节点跟在各自父节点下面 */
export interface CreateTreeInput {
  roleId: string
  roots: ProposedBranchNode[]
}

export interface BranchRepo {
  create(input: CreateBranchInput): Branch
  /**
   * 一次建一整棵树（S13 的「建议树」确认后入库）。
   *
   * 为什么必须是一个方法而不是循环调 `create`：中途失败会留下半棵树，
   * 而用户看到的是「一半的分支 + 一堆报错」，还得手工删。
   * 所以整棵树包在一个事务里，任何一步抛错全部回滚。
   */
  createTree(input: CreateTreeInput): Branch[]
  get(id: string): Branch | null
  listByRole(roleId: string): Branch[]
  listByRoles(roleIds: readonly string[]): Branch[]
  children(parentId: string): Branch[]
  update(id: string, patch: UpdateBranchInput): Branch
  /** 拖拽移动：改父节点。拒绝成环、拒绝跨角色树，并重算整棵子树的密级 */
  move(id: string, parentId: string | null): Branch
  /** `visibleOnly` 时 entries / sideRefs 只统计可见条目；被隐藏的只回 hasLocked 布尔（D51） */
  impact(id: string, options?: { visibleOnly?: boolean }): BranchImpact
  /** 删除前先确认没有子分支 / 条目 / 旁支引用，避免删出一堆孤儿 */
  remove(id: string, options?: { vaultLocked?: boolean }): void
  softDelete(id: string): void
}

export function findActiveBranch(db: Database, id: string): Branch | null {
  return camelize<Branch>(db.prepare('SELECT * FROM branch WHERE id = :id AND deleted_at IS NULL').get({ id }))
}

export function createBranchRepo(db: Database, now: () => number): BranchRepo {
  const get = (id: string): Branch | null => findActiveBranch(db, id)
  const clearGraphExpansion = db.prepare('DELETE FROM graph_expansion WHERE branch_id = :branchId')

  function impact(id: string, options?: { visibleOnly?: boolean }): BranchImpact {
    const count = (sql: string): number => db.prepare(sql).get<{ c: number }>({ id })?.c ?? 0
    const all = {
      childBranches: count('SELECT COUNT(*) AS c FROM branch WHERE parent_id = :id AND deleted_at IS NULL'),
      entries: count('SELECT COUNT(*) AS c FROM entry WHERE primary_branch_id = :id AND deleted_at IS NULL'),
      sideRefs: count('SELECT COUNT(*) AS c FROM ref WHERE branch_id = :id AND deleted_at IS NULL')
    }
    if (!options?.visibleOnly) return { ...all, visibleOnly: false, hasLocked: false }
    /* 锁定时聚合数只统计 public / shared；被藏起来的只回布尔，不回数量（D51）。 */
    const visible = "security IN ('public', 'shared')"
    const entries = count(`SELECT COUNT(*) AS c FROM entry WHERE primary_branch_id = :id AND deleted_at IS NULL AND ${visible}`)
    const sideRefs = count(`SELECT COUNT(*) AS c FROM ref r JOIN entry e ON e.id = r.entry_id WHERE r.branch_id = :id AND r.deleted_at IS NULL AND e.deleted_at IS NULL AND e.${visible}`)
    return {
      childBranches: all.childBranches,
      entries,
      sideRefs,
      visibleOnly: true,
      hasLocked: entries !== all.entries || sideRefs !== all.sideRefs
    }
  }

  function childrenOf(parentId: string): Branch[] {
    return camelizeAll<Branch>(
      db
        .prepare('SELECT * FROM branch WHERE parent_id = :parentId AND deleted_at IS NULL ORDER BY sort ASC, created_at ASC, id ASC')
        .all({ parentId })
    )
  }

  /** 子分支密级不能比父分支更公开（D9 的继承规则）。 */
  function resolveSecurity(inherited: SecurityLevel, override: SecurityLevel | null): SecurityLevel {
    const effective = override ?? inherited
    if (SECURITY_RANK[effective] < SECURITY_RANK[inherited]) {
      throw new Error(`子分支密级不能比父分支更公开（父 ${inherited}，子 ${effective}）`)
    }
    return effective
  }

  /** 某分支的全部后代 id（用来防环） */
  function descendantsOf(id: string): string[] {
    const out: string[] = []
    const queue = [id]
    while (queue.length > 0) {
      const current = queue.shift() as string
      for (const kid of childrenOf(current)) {
        out.push(kid.id)
        queue.push(kid.id)
      }
    }
    return out
  }

  /** 父节点变了，整棵子树的生效密级要跟着重算（子 ≥ 父） */
  function recomputeSubtree(id: string): void {
    let frontier = [id]
    while (frontier.length > 0) {
      const next: string[] = []
      for (const parentId of frontier) {
        const parent = get(parentId)
        if (!parent) continue
        for (const kid of childrenOf(parentId)) {
          const security = resolveSecurity(parent.security, kid.securityOverride)
          if (security !== kid.security) {
            db.prepare('UPDATE branch SET security = :security, updated_at = :ts WHERE id = :id').run({
              id: kid.id,
              security,
              ts: now()
            })
          }
          next.push(kid.id)
        }
      }
      frontier = next
    }
  }

  function markDeleted(id: string): void {
    const ts = now()
    clearGraphExpansion.run({ branchId: id })
    db.prepare('UPDATE branch SET deleted_at = :ts, updated_at = :ts WHERE id = :id AND deleted_at IS NULL').run({
      id,
      ts
    })
  }

  function remove(id: string, options?: { vaultLocked?: boolean }): void {
    db.transaction(() => {
      if (!get(id)) return

      const { childBranches, entries, sideRefs } = impact(id)
      if (childBranches > 0) throw new Error('这个分支下还有子分支，先把它们移走或删掉')
      /* 锁定时不报数量：数字本身也是敏感条目的数量（D51）。门禁始终用全量计数。 */
      if (entries > 0) throw new Error(options?.vaultLocked ? '这个分支还挂着条目，先移走再删' : `这个分支还挂着 ${entries} 条条目，先移走再删`)
      if (sideRefs > 0) throw new Error(options?.vaultLocked ? '这个分支还被旁支引用，先取消引用再删' : `这个分支还被 ${sideRefs} 条旁支引用，先取消引用再删`)

      markDeleted(id)
    })
  }

  /* 先建对象再返回，是为了让 createTree 能复用 create——
   * 用 `this` 的话，`const { create } = repo` 这种解构一拆就炸。 */
  const api: BranchRepo = {
    create: (input) => db.transaction(() => {
      let inherited: SecurityLevel = 'public'
      if (input.parentId) {
        const parent = get(input.parentId)
        if (!parent) throw new Error(`parent branch not found: ${input.parentId}`)
        if (parent.roleId !== input.roleId) throw new Error('分支只能在同一个角色树里')
        inherited = parent.security
      }

      const override = input.securityOverride ?? null
      const security = resolveSecurity(inherited, override)
      const id = randomUUID()
      const ts = now()

      /* 不传 sort = 排到同级最后。默认给 0 会让同一层的分支挤在一个 sort 上，
       * 顺序只能靠 id 兜底 —— 用户按 A、B、C 建三个分支，看到的却是随机排列。
       * 存量数据不动，只有新建的往后排。 */
      const next =
        input.sort ??
        (db
          .prepare(
            `SELECT COALESCE(MAX(sort), -1) + 1 AS n
               FROM branch
              WHERE role_id = :roleId AND parent_id IS :parentId AND deleted_at IS NULL`
          )
          .get<{ n: number }>({ roleId: input.roleId, parentId: input.parentId ?? null })?.n ?? 0)

      db.prepare(
        `INSERT INTO branch
           (id, role_id, parent_id, name, template_id, security, security_override, crypto_ref, sort, created_at, updated_at)
         VALUES
           (:id, :roleId, :parentId, :name, :templateId, :security, :securityOverride, NULL, :sort, :ts, :ts)`
      ).run(
        toParams({
          id,
          roleId: input.roleId,
          parentId: input.parentId ?? null,
          name: input.name,
          templateId: input.templateId ?? null,
          security,
          securityOverride: override,
          sort: Number(next),
          ts
        })
      )

      return get(id) as Branch
    }),

    createTree(input) {
      const roots = input.roots
      if (roots.length === 0) throw new Error('这棵树是空的，至少留一个分支')

      const created: Branch[] = []

      /* 整棵树一个事务：任何一个节点失败，全部回滚。
       * 半棵树比没有树更糟——用户得自己找出哪些建了、哪些没建。 */
      db.transaction(() => {
        /* sort 用「同级序号」而不是 MAX+1：用户看到的顺序就是传进来的顺序，
         * 不该因为在后面补建过别的分支而错位。 */
        const walk = (nodes: ProposedBranchNode[], parentId: string | null): void => {
          nodes.forEach((node, index) => {
            const name = node.name.trim()
            /* 空名字在建到第 N 个时才炸，正好用来证明事务真的回滚了；
             * 顺带挡住"库里出现一行没有名字的分支"这种界面没法显示的状态 */
            if (!name) throw new Error('分支名不能为空')
            const branch = api.create({
              roleId: input.roleId,
              parentId,
              name,
              sort: index
            })
            created.push(branch)
            if (node.children.length > 0) walk(node.children, branch.id)
          })
        }
        walk(roots, null)
      })

      return created
    },

    get,
    impact,

    listByRole(roleId) {
      return camelizeAll<Branch>(
        db
          .prepare('SELECT * FROM branch WHERE role_id = :roleId AND deleted_at IS NULL ORDER BY sort ASC, created_at ASC, id ASC')
          .all({ roleId })
      )
    },

    listByRoles(roleIds) {
      return sqlInChunks(roleIds).flatMap((chunk) => {
        const params = Object.fromEntries(chunk.map((id, index) => [`role${index}`, id]))
        const placeholders = chunk.map((_, index) => `:role${index}`).join(', ')
        return camelizeAll<Branch>(db.prepare(`SELECT * FROM branch WHERE role_id IN (${placeholders}) AND deleted_at IS NULL`).all(params))
      }).sort((a, b) => a.roleId.localeCompare(b.roleId) || a.sort - b.sort || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    },

    children: childrenOf,

    update: (id, patch) => db.transaction(() => {
      const current = get(id)
      if (!current) throw new Error(`branch not found: ${id}`)

      const parent = current.parentId === null ? null : get(current.parentId)
      if (current.parentId !== null && !parent) throw new Error(`parent branch not found: ${current.parentId}`)
      const override = patch.securityOverride === undefined ? current.securityOverride : patch.securityOverride
      const security = resolveSecurity(parent?.security ?? 'public', override)

      db.prepare(
        `UPDATE branch
            SET name = :name, template_id = :templateId, security = :security,
                security_override = :securityOverride, sort = :sort, updated_at = :ts
          WHERE id = :id`
      ).run(
        toParams({
          id,
          name: patch.name ?? current.name,
          templateId: patch.templateId === undefined ? current.templateId : patch.templateId,
          security,
          securityOverride: override,
          sort: patch.sort ?? current.sort,
          ts: now()
        })
      )
      return get(id) as Branch
    }),

    move: (id, parentId) => db.transaction(() => {
      const branch = get(id)
      if (!branch) throw new Error(`branch not found: ${id}`)

      let inherited: SecurityLevel = 'public'
      if (parentId !== null) {
        if (parentId === id) throw new Error('不能把分支挂到自己下面')
        if (descendantsOf(id).includes(parentId)) throw new Error('不能把分支挂到它自己的子分支下面（会成环）')
        const parent = get(parentId)
        if (!parent) throw new Error(`target branch not found: ${parentId}`)
        if (parent.roleId !== branch.roleId) throw new Error('分支只能在同一个角色树里移动')
        inherited = parent.security
      }
      // 先算：移动后这个分支自身密级是否还合法（新父级可能比它更严格）
      const security = resolveSecurity(inherited, branch.securityOverride)

      db.prepare('UPDATE branch SET parent_id = :parentId, security = :security, updated_at = :ts WHERE id = :id').run({
        id,
        parentId,
        security,
        ts: now()
      })
      recomputeSubtree(id)
      return get(id) as Branch
    }),

    remove,
    softDelete: remove
  }

  return api
}
