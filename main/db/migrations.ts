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
