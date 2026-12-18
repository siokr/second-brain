/**
 * 迁移（m1-plan 纪律 3：从 S1 就有 schema_version，任何改表都走迁移）。
 *
 * 规则：
 * - 已经发布过的迁移**永不修改**，只能追加新版本
 * - 每个迁移在自己的事务里执行，失败即回滚，不会留下半套表
 * - 版本号是整数，单调递增，不跳号
 */
import type { Database } from './database'

export interface Migration {
  version: number
  name: string
  sql: string
}

export interface MigrateResult {
  from: number
  to: number
  applied: number[]
}

// v5 备份迁移前也用同一条件计算应保留的向量数。此 SQL 属于 v6，发布后冻结。
export const V6_INDEXABLE_ENTRY = `
  SELECT 1 FROM entry e JOIN branch b ON b.id = e.primary_branch_id JOIN role r ON r.id = b.role_id
  WHERE e.id = entry_embedding.entry_id AND e.deleted_at IS NULL
    AND b.deleted_at IS NULL AND r.deleted_at IS NULL
    AND e.security IN ('public','shared') AND b.security IN ('public','shared')
`

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: `
      CREATE TABLE role (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        icon        TEXT,
        color       TEXT,
        sort        INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL,
        deleted_at  INTEGER
      );
      CREATE UNIQUE INDEX ux_role_name_alive ON role (name) WHERE deleted_at IS NULL;

      CREATE TABLE template (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        fields      TEXT NOT NULL DEFAULT '[]',
        merged_into TEXT REFERENCES template (id),
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL,
        deleted_at  INTEGER
      );

      CREATE TABLE branch (
        id                TEXT PRIMARY KEY,
        role_id           TEXT NOT NULL REFERENCES role (id),
        parent_id         TEXT REFERENCES branch (id),
        name              TEXT NOT NULL,
        template_id       TEXT REFERENCES template (id),
        security          TEXT NOT NULL DEFAULT 'public'
                          CHECK (security IN ('public', 'shared', 'encrypted', 'strict')),
        security_override TEXT
                          CHECK (security_override IN ('public', 'shared', 'encrypted', 'strict')),
        crypto_ref        TEXT,
        sort              INTEGER NOT NULL DEFAULT 0,
        created_at        INTEGER NOT NULL,
        updated_at        INTEGER NOT NULL,
        deleted_at        INTEGER
      );
      CREATE INDEX ix_branch_role ON branch (role_id, sort);
      CREATE INDEX ix_branch_parent ON branch (parent_id);

      CREATE TABLE entry (
        id                TEXT PRIMARY KEY,
        primary_branch_id TEXT NOT NULL REFERENCES branch (id),
        title             TEXT NOT NULL,
        body_md           TEXT NOT NULL DEFAULT '',
        template_id       TEXT REFERENCES template (id),
        fields            TEXT NOT NULL DEFAULT '{}',
        security          TEXT NOT NULL DEFAULT 'public'
                          CHECK (security IN ('public', 'shared', 'encrypted', 'strict')),
        created_at        INTEGER NOT NULL,
        updated_at        INTEGER NOT NULL,
        deleted_at        INTEGER
      );
      CREATE INDEX ix_entry_branch ON entry (primary_branch_id, created_at);
      CREATE INDEX ix_entry_title ON entry (title);

      CREATE TABLE entry_role (
        entry_id   TEXT NOT NULL REFERENCES entry (id),
        role_id    TEXT NOT NULL REFERENCES role (id),
        created_at INTEGER NOT NULL,
        PRIMARY KEY (entry_id, role_id)
      );
      CREATE INDEX ix_entry_role_role ON entry_role (role_id);

      CREATE TABLE ref (
        id            TEXT PRIMARY KEY,
        entry_id      TEXT NOT NULL REFERENCES entry (id),
        branch_id     TEXT NOT NULL REFERENCES branch (id),
        weight_manual REAL CHECK (weight_manual IS NULL OR (weight_manual >= 0 AND weight_manual <= 1)),
        note          TEXT,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL,
        deleted_at    INTEGER
      );
      CREATE UNIQUE INDEX ux_ref_alive ON ref (entry_id, branch_id) WHERE deleted_at IS NULL;
      CREATE INDEX ix_ref_branch ON ref (branch_id);

      CREATE TABLE attachment (
        id         TEXT PRIMARY KEY,
        entry_id   TEXT NOT NULL REFERENCES entry (id),
        sha256     TEXT NOT NULL,
        filename   TEXT NOT NULL,
        mime       TEXT,
        size       INTEGER NOT NULL,
        parsed     INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE INDEX ix_attachment_entry ON attachment (entry_id);
      CREATE INDEX ix_attachment_sha ON attachment (sha256);

      CREATE TABLE weight_stat (
        target_type   TEXT NOT NULL CHECK (target_type IN ('entry', 'branch')),
        target_id     TEXT NOT NULL,
        visit_count   INTEGER NOT NULL DEFAULT 0,
        last_visit_at INTEGER,
        ref_in_count  INTEGER NOT NULL DEFAULT 0,
        updated_at    INTEGER NOT NULL,
        PRIMARY KEY (target_type, target_id)
      );
    `
  },
  /**
   * v2（S14 反馈 #7「模板建议先自带几个常用模板」）：预置 3 个常用模板。
   *
   * 这是**数据迁移**，不是表结构迁移 —— 但仍然放进 MIGRATIONS 数组：
   * 「新库打开就该有几个能直接用的模板」是一件事，散在启动代码里塞
   * 迟早和迁移顺序打架，而且老库升级时会漏。
   *
   * 两个刻意的决定：
   * 1. **只给没有活的模板的库塞**（`WHERE NOT EXISTS (… deleted_at IS NULL)`）。
   *    老库里用户已经建过 / 合并过自己的模板，升级时再塞三个陌生的进去只会碍事。
   *    判据用「活的模板」而不是「所有模板」：用户把自带的删干净了，
   *    升级后重新拿到三个可用模板，比面对一个空下拉框有用。
   * 2. **固定 UUID**：迁移本身只跑一次，但固定 id 让它哪怕被手动重跑
   *    也不会造出重复行（与上面的 NOT EXISTS 是双保险）。
   */
  {
    version: 2,
    name: 'seed-templates',
    sql: `
      INSERT INTO template (id, name, fields, merged_into, created_at, updated_at, deleted_at)
      SELECT id, name, fields, NULL, created_at, updated_at, NULL
      FROM (
        SELECT
          '1f5a1e0c-9a1b-4c8e-8f11-6a0d2b7c3e01' AS id,
          '抽卡记录' AS name,
          '[{"key":"game","type":"text","label":"游戏"},{"key":"pulls","type":"number","label":"抽数"},{"key":"got","type":"boolean","label":"出货没"},{"key":"mood","type":"rating","label":"心情","max":5}]' AS fields,
          1793597150523 AS created_at,
          1793597150523 AS updated_at
        UNION ALL SELECT
          '1f5a1e0c-9a1b-4c8e-8f11-6a0d2b7c3e02',
          '日记',
          '[{"key":"date","type":"date","label":"日期"},{"key":"mood","type":"rating","label":"心情","max":5},{"key":"weather","type":"text","label":"天气"}]',
          1793597150523,
          1793597150523
        UNION ALL SELECT
          '1f5a1e0c-9a1b-4c8e-8f11-6a0d2b7c3e03',
          '读书笔记',
          '[{"key":"book","type":"text","label":"书名"},{"key":"author","type":"text","label":"作者"},{"key":"progress","type":"number","label":"进度%"},{"key":"rating","type":"rating","label":"评分","max":5}]',
          1793597150523,
          1793597150523
      )
      WHERE NOT EXISTS (SELECT 1 FROM template WHERE deleted_at IS NULL);
    `
  },
  {
    version: 3,
    name: 'entry-history',
    sql: `
      CREATE TABLE entry_history (
        id          TEXT PRIMARY KEY,
        entry_id    TEXT NOT NULL REFERENCES entry (id) ON DELETE CASCADE,
        title       TEXT NOT NULL,
        body_md     TEXT NOT NULL DEFAULT '',
        template_id TEXT REFERENCES template (id),
        fields      TEXT NOT NULL DEFAULT '{}',
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX ix_entry_history_entry
        ON entry_history (entry_id, created_at DESC);
    `
  },
  {
    version: 4,
    name: 'graph-preferences',
    sql: `
      CREATE TABLE graph_node_position (
        scope_key TEXT NOT NULL,
        layout_key TEXT NOT NULL,
        node_id TEXT NOT NULL,
        x REAL NOT NULL,
        y REAL NOT NULL,
        z REAL NOT NULL,
        fixed INTEGER NOT NULL CHECK (fixed IN (0, 1)),
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (scope_key, layout_key, node_id)
      );

      CREATE TABLE graph_expansion (
        scope_key TEXT NOT NULL,
        branch_id TEXT NOT NULL REFERENCES branch (id) ON DELETE CASCADE,
        pinned INTEGER NOT NULL CHECK (pinned IN (0, 1)),
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (scope_key, branch_id)
      );
    `
  },
  /**
   * v5（S24 本地语义检索，D53）：只持久化 public / shared 条目的向量。
   * encrypted / strict 的向量永不落盘；锁定时它们完全不参与。只增表，不重建库。
   */
  {
    version: 5,
    name: 'entry-embedding',
    sql: `
      CREATE TABLE entry_embedding (
        entry_id     TEXT PRIMARY KEY REFERENCES entry (id) ON DELETE CASCADE,
        model        TEXT NOT NULL,
        dim          INTEGER NOT NULL CHECK (dim > 0),
        content_hash TEXT NOT NULL,
        vector       BLOB NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE INDEX ix_entry_embedding_model ON entry_embedding (model, dim);
    `
  },
  {
    version: 6,
    name: 'invalidate-private-embeddings',
    sql: `
      DELETE FROM entry_embedding WHERE NOT EXISTS (${V6_INDEXABLE_ENTRY});
      CREATE TRIGGER embedding_entry AFTER UPDATE OF security, deleted_at, primary_branch_id ON entry
      WHEN NEW.deleted_at IS NOT NULL OR NEW.security NOT IN ('public','shared')
        OR NEW.primary_branch_id <> OLD.primary_branch_id
      BEGIN
        DELETE FROM entry_embedding WHERE entry_id = NEW.id;
      END;
      CREATE TRIGGER embedding_branch AFTER UPDATE OF security, deleted_at, role_id ON branch
      WHEN NEW.deleted_at IS NOT NULL OR NEW.security NOT IN ('public','shared') OR NEW.role_id <> OLD.role_id
      BEGIN
        DELETE FROM entry_embedding WHERE entry_id IN (SELECT id FROM entry WHERE primary_branch_id = NEW.id);
      END;
      CREATE TRIGGER embedding_role AFTER UPDATE OF deleted_at ON role WHEN NEW.deleted_at IS NOT NULL
      BEGIN
        DELETE FROM entry_embedding WHERE entry_id IN (
          SELECT e.id FROM entry e JOIN branch b ON b.id = e.primary_branch_id WHERE b.role_id = NEW.id
        );
      END;
    `
  }
]

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0

function ensureVersionTable(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    )
  `)
}

export function currentVersion(db: Database): number {
  const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_version').get<{ v: number }>()
  return row?.v ?? 0
}

/** 幂等：已是最新版就什么都不做。 */
export function migrate(db: Database, now = Date.now()): MigrateResult {
  ensureVersionTable(db)
  const from = currentVersion(db)
  const pending = MIGRATIONS.filter((m) => m.version > from).sort((a, b) => a.version - b.version)
  const applied: number[] = []

  for (const migration of pending) {
    db.transaction(() => {
      db.exec(migration.sql)
      db.prepare('INSERT INTO schema_version (version, name, applied_at) VALUES (:version, :name, :appliedAt)').run({
        version: migration.version,
        name: migration.name,
        appliedAt: now
      })
    })
    applied.push(migration.version)
  }

  return { from, to: currentVersion(db), applied }
}
