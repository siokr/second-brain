import { doesNotThrow, throws } from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DatabaseSync, StatementSync } from 'node:sqlite'
import { mock } from 'node:test'
import { openAppDatabase, type Database } from '../../main/db'
import { LATEST_VERSION, MIGRATIONS } from '../../main/db/migrations'

let checks = 0

function assert(condition: unknown, message: string): asserts condition {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

function verifyRejectedDatabaseReleasesHandle(path: string, sqliteMessage: string): void {
  const bytes = readFileSync(path)
  let connection: DatabaseSync | undefined
  const connections = new Set<DatabaseSync>()
  let initializationError: unknown
  function observe<T>(run: () => T): T {
    try {
      return run()
    } catch (error) {
      initializationError = error
      throw error
    }
  }
  const nativeExec = DatabaseSync.prototype.exec
  const nativePrepare = DatabaseSync.prototype.prepare
  const nativeAll: () => ReturnType<StatementSync['all']> = StatementSync.prototype.all
  const exec = mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    connection = this
    connections.add(this)
    observe(() => nativeExec.call(this, sql))
  })
  const prepare = mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
    connection = this
    connections.add(this)
    return observe(() => nativePrepare.call(this, sql))
  })
  const all = mock.method(StatementSync.prototype, 'all', function (this: StatementSync) {
    return observe(() => nativeAll.call(this))
  })
  try {
    throws(() => openAppDatabase(path).close(), (error: unknown) => {
      assert(
        error instanceof Error && 'code' in error &&
          error.code === 'ERR_SQLITE_ERROR' && error.message === sqliteMessage,
        `打开损坏库必须抛出 SQLite 初始化错误（期望 ${sqliteMessage}，实际 ${String(error)}）`
      )
      assert(error === initializationError, `必须原样抛出 SQLite 初始化错误（${basename(path)}）`)
      return true
    }, `SQLite 必须拒绝打开 ${basename(path)}`)
    const after = readFileSync(path)
    equal(createHash('sha256').update(after).digest('hex'), createHash('sha256').update(bytes).digest('hex'),
      `损坏库的 SHA-256 必须保持不变（${basename(path)}）`)
    assert(after.equals(bytes), '损坏库原始字节必须保留')
    doesNotThrow(() => unlinkSync(path), '打开失败后，同一进程必须能立即删除损坏库')
    checks += 1
    // 在允许删除仍打开的文件的平台上，也直接检查连接状态。
    equal(connection?.isOpen, false, '打开损坏库失败后必须关闭原生连接')
    equal(connections.size, 1, '损坏库只能进入只读预检，不能打开第二个连接尝试恢复')
  } finally {
    all.mock.restore()
    prepare.mock.restore()
    exec.mock.restore()
    if (connection?.isOpen) connection.close()
  }
}

function verifyCorruptDatabases(): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-corrupt-db-'))
  try {
    const invalid = join(dir, 'corrupt.db')
    writeFileSync(invalid, Buffer.alloc(32, 0x41))
    verifyRejectedDatabaseReleasesHandle(invalid, 'file is not a database')
    for (const withWal of [false, true]) {
      const path = join(dir, withWal ? 'corrupt-with-wal.db' : 'corrupt-root-page.db')
      const bytes = makeCorruptRootPage(path, withWal)
      const walPath = `${path}-wal`
      const walBefore = withWal ? readFileSync(walPath) : undefined
      writeFileSync(path, bytes)
      verifyRejectedDatabaseReleasesHandle(path, 'database disk image is malformed')
      if (walBefore) {
        assert(existsSync(walPath), '打开损坏 WAL 模式数据库失败后必须保留 WAL 文件')
        equal(createHash('sha256').update(readFileSync(walPath)).digest('hex'),
          createHash('sha256').update(walBefore).digest('hex'), '损坏库的 WAL 文件 SHA-256 必须保持不变')
        // SHM 是 SQLite 可重建的共享内存索引。SQLite 可以更新它，失败后必须释放其句柄。
        const shmPath = `${path}-shm`
        if (existsSync(shmPath)) unlinkSync(shmPath)
        unlinkSync(walPath)
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function crashAfterSql(path: string, sql: string): void {
  const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', `
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(process.argv[1])
    db.exec(process.argv[2])
    process.exit(0)
  `, path, sql], { encoding: 'utf8' })
  if (result.error) throw result.error
  assert(result.status === 0, `生成遗留日志失败：${result.stderr}`)
}

function verifyHotRollbackRecovery(failRecheck = false): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-hot-journal-'))
  const path = join(dir, 'hot-rollback.db')
  const journal = `${path}-journal`
  try {
    const seed = openAppDatabase(path)
    let roleId: string
    try {
      roleId = seed.repos.roles.create({ name: 'committed-role' }).id
      seed.db.exec(`
        CREATE TABLE hot_journal_fixture (id INTEGER PRIMARY KEY, value BLOB);
        WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM seq WHERE i < 64)
        INSERT INTO hot_journal_fixture SELECT i, zeroblob(4000) FROM seq;
      `)
    } finally {
      seed.close()
    }
    const rollbackMode = new DatabaseSync(path)
    try {
      rollbackMode.exec('PRAGMA journal_mode = DELETE')
    } finally {
      rollbackMode.close()
    }
    const beforeTransaction = readFileSync(path)
    // 小缓存迫使 SQLite 在事务提交前把部分脏页写入主库。进程退出时留下热回滚日志。
    crashAfterSql(path, `
      PRAGMA cache_size = 1;
      BEGIN IMMEDIATE;
      UPDATE role SET name = 'uncommitted-role' WHERE name = 'committed-role';
      UPDATE hot_journal_fixture SET value = randomblob(4000);
    `)
    assert(!readFileSync(path).equals(beforeTransaction), '热回滚夹具的事务必须把未提交脏页写入主库')
    assert(existsSync(journal), '热回滚夹具必须存在原始回滚日志')

    const rollbackError = Object.assign(new Error('attempt to write a readonly database'), {
      code: 'ERR_SQLITE_ERROR', errcode: 776
    })
    verifyDatabaseInitializationAndCloseErrors('热回滚预检', /^PRAGMA quick_check/, path, rollbackError)

    const operations: string[] = []
    const connections = new Set<DatabaseSync>()
    const nativePrepare = DatabaseSync.prototype.prepare
    const nativeExec = DatabaseSync.prototype.exec
    const prepare = mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
      connections.add(this)
      if (sql === 'PRAGMA quick_check') operations.push('quick_check')
      return nativePrepare.call(this, sql)
    })
    const exec = mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
      connections.add(this)
      if (sql === 'PRAGMA journal_mode = WAL') operations.push('WAL')
      if (sql.includes('CREATE TABLE IF NOT EXISTS schema_version')) operations.push('迁移')
      nativeExec.call(this, sql)
    })
    try {
      assert(existsSync(journal), '恢复前必须保留热回滚日志')
      if (failRecheck) {
        const all = mock.method(StatementSync.prototype, 'all', () => [{ quick_check: 'recovered page damaged' }], { times: 1 })
        try {
          throws(() => openAppDatabase(path).close(), /quick_check.*recovered page damaged/,
            '回滚后复检非 ok 必须拒绝打开')
          checks += 1
          equal(operations, ['quick_check', 'quick_check'], '回滚后复检失败必须发生在 WAL 设置和迁移之前')
          assert([...connections].every((connection) => !connection.isOpen), '回滚后复检失败必须关闭原生连接')
        } finally {
          all.mock.restore()
        }
        return
      }
      const app = openAppDatabase(path)
      try {
        equal(operations, ['quick_check', 'quick_check', 'WAL', '迁移'], '热回滚恢复后必须在写入初始化前复检')
        equal(app.repos.roles.get(roleId)?.name, 'committed-role', '热回滚后必须保留已提交角色并撤销未提交修改')
        equal(app.db.prepare('SELECT COUNT(*) AS n FROM hot_journal_fixture WHERE value = zeroblob(4000)').get()?.n,
          64, '热回滚后必须撤销所有未提交脏页')
        assert(!existsSync(journal), 'SQLite 完成热回滚后应清理回滚日志')
        equal(app.repos.roles.create({ name: 'after-recovery' }).name, 'after-recovery', '热回滚后应用仍能写入数据库')
      } finally {
        app.close()
      }
    } finally {
      exec.mock.restore()
      prepare.mock.restore()
      for (const connection of connections) if (connection.isOpen) connection.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function verifyCommittedWalOnOpen(): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-committed-wal-'))
  const path = join(dir, 'committed-wal.db')
  try {
    const seed = openAppDatabase(path)
    let roleId: string
    try {
      roleId = seed.repos.roles.create({ name: 'before-wal' }).id
    } finally {
      seed.close()
    }
    const before = readFileSync(path)
    crashAfterSql(path, `
      PRAGMA journal_mode = WAL;
      PRAGMA wal_autocheckpoint = 0;
      UPDATE role SET name = 'committed-in-wal' WHERE name = 'before-wal';
    `)
    assert(readFileSync(path).equals(before), '已提交修改尚未写回主库')
    assert(readFileSync(`${path}-wal`).length > 32, '子进程必须留下含提交页的 WAL')
    const app = openAppDatabase(path)
    try {
      equal(app.repos.roles.get(roleId)?.name, 'committed-in-wal', '正常打开必须保留仅存于 WAL 的提交')
    } finally {
      app.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function verifyOlderSchemaMigrates(): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-old-schema-'))
  const path = join(dir, 'schema-v1.db')
  try {
    const seed = new DatabaseSync(path)
    try {
      const first = MIGRATIONS[0]!
      seed.exec(first.sql)
      seed.exec('CREATE TABLE schema_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)')
      seed.prepare('INSERT INTO schema_version VALUES (?, ?, 1)').run(first.version, first.name)
      seed.exec("INSERT INTO role (id, name, created_at, updated_at) VALUES ('legacy-role', 'legacy data', 1, 1)")
    } finally {
      seed.close()
    }
    const app = openAppDatabase(path)
    try {
      equal(app.migration, { from: 1, to: LATEST_VERSION, applied: MIGRATIONS.slice(1).map(({ version }) => version) },
        '旧版库通过预检后必须实际执行剩余迁移')
      equal(app.repos.roles.get('legacy-role')?.name, 'legacy data', '迁移必须保留旧版角色数据')
    } finally {
      app.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function makeCorruptRootPage(path: string, withWal: boolean): Buffer {
  const seed = new DatabaseSync(path)
  const pageSize = 4096
  let rootPage: number
  try {
    seed.exec(`PRAGMA page_size = ${pageSize}; PRAGMA journal_mode = DELETE;`)
    seed.exec('CREATE TABLE schema_version (version INTEGER PRIMARY KEY, name TEXT, applied_at INTEGER)')
    if (withWal) seed.exec('CREATE TABLE unrelated (value INTEGER)')
    rootPage = Number(seed.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'schema_version'").get()?.rootpage)
  } finally {
    seed.close()
  }
  if (withWal) {
    // 模拟进程退出时 WAL 已提交、还没写回主库。另一张表写入不会掩盖损坏的根页。
    crashAfterSql(path, 'PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; INSERT INTO unrelated VALUES (123)')
  }
  const bytes = readFileSync(path)
  // 保留 SQLite 文件头，只破坏 schema_version 表的根页类型。
  bytes[(rootPage - 1) * pageSize] = 0xff
  return bytes
}

function verifyQuickCheckRejectsInvalidResults(): void {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-quick-check-'))
  const cases = [
    { rows: [{ quick_check: 'Page 2 is damaged' }], detail: 'Page 2 is damaged' },
    { rows: [{ quick_check: 'ok' }, { quick_check: 'Page 3 is damaged' }], detail: 'Page 3 is damaged' },
    { rows: [], detail: '未返回结果' }
  ]
  try {
    for (const [index, { rows, detail }] of cases.entries()) {
      const path = join(dir, `quick-check-${index}.db`)
      const seed = new DatabaseSync(path)
      try {
        seed.exec('CREATE TABLE quick_check_fixture (value INTEGER)')
      } finally {
        seed.close()
      }
      const all = mock.method(StatementSync.prototype, 'all', function (this: StatementSync) {
        equal(this.sourceSQL, 'PRAGMA quick_check', '注入的结果只能替换完整性预检')
        return rows
      }, { times: 1 })
      try {
        throws(() => openAppDatabase(path).close(), (error: unknown) => {
          assert(error instanceof Error && error.message.includes('quick_check') && error.message.includes(detail),
            '预检没有恰好一行 ok 时，必须保留预检原因并拒绝打开')
          return true
        }, `预检没有恰好一行 ok 时，必须拒绝打开（${detail}）`)
        doesNotThrow(() => unlinkSync(path), '预检返回异常结果后必须立即释放数据库文件')
        checks += 1
      } finally {
        all.mock.restore()
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function verifyDatabaseInitializationAndCloseErrors(
  stage: string,
  initializationSql: RegExp,
  path = ':memory:',
  initializationError = new Error('初始化失败')
): void {
  let connection: DatabaseSync | undefined
  const closeError = new Error('关闭连接失败')
  function injectFailure(db: DatabaseSync, sql: string): void {
    connection = db
    if (initializationSql.test(sql)) throw initializationError
  }
  const nativeExec = DatabaseSync.prototype.exec
  const nativePrepare = DatabaseSync.prototype.prepare
  const exec = mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    injectFailure(this, sql)
    nativeExec.call(this, sql)
  })
  const prepare = mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
    injectFailure(this, sql)
    return nativePrepare.call(this, sql)
  })
  const close = mock.method(DatabaseSync.prototype, 'close', () => {
    throw closeError
  })
  try {
    throws(() => openAppDatabase(path).close(), (error: unknown) => {
      assert(error instanceof AggregateError, `${stage}和关闭都失败时，必须同时报告两个错误`)
      assert(error.cause === initializationError, `${stage}错误必须是双错误的主因`)
      assert(
        error.errors.length === 2 && error.errors[0] === initializationError && error.errors[1] === closeError,
        `双错误必须保留原始${stage}错误和关闭错误`
      )
      return true
    })
  } finally {
    close.mock.restore()
    prepare.mock.restore()
    exec.mock.restore()
    if (connection?.isOpen) connection.close()
  }
}

function verifyRepositoryInitializationFailure(closeError?: Error): void {
  const repositories = require('../../main/repos') as typeof import('../../main/repos')
  const initializationError = new Error('仓储初始化失败')
  let database: Database | undefined
  let closed = false
  const create = mock.method(repositories, 'createRepositories', (db: Database) => {
    database = db
    throw initializationError
  })
  const nativeClose = DatabaseSync.prototype.close
  const close = mock.method(DatabaseSync.prototype, 'close', function (this: DatabaseSync) {
    if (closeError) throw closeError
    nativeClose.call(this)
    closed = true
  })
  try {
    throws(() => openAppDatabase(':memory:'), (error: unknown) => {
      if (!closeError) {
        assert(error === initializationError, '仓储初始化失败且关闭成功时，必须抛出原始仓储错误')
        assert(closed, '仓储初始化失败后必须关闭连接')
      } else {
        assert(error instanceof AggregateError, '仓储初始化与关闭同时失败时，必须报告两个错误')
        assert(error.cause === initializationError, '仓储初始化错误必须是双错误的主因')
        assert(error.errors.length === 2 && error.errors[0] === initializationError && error.errors[1] === closeError,
          '仓储初始化与关闭的两个原始错误必须保留')
      }
      return true
    })
    equal(create.mock.callCount(), 1, '确实执行了 createRepositories')
    equal(close.mock.callCount(), 1, '仓储初始化失败时必须尝试关闭一次')
  } finally {
    close.mock.restore()
    create.mock.restore()
    if (!closed) database?.close()
  }
}

export function verifyDatabaseOpening(): number {
  verifyCommittedWalOnOpen()
  verifyCorruptDatabases()
  verifyQuickCheckRejectsInvalidResults()
  verifyDatabaseInitializationAndCloseErrors('连接初始化', /^PRAGMA foreign_keys/)
  verifyRepositoryInitializationFailure()
  verifyRepositoryInitializationFailure(new Error('关闭仓储数据库失败'))
  verifyDatabaseInitializationAndCloseErrors('迁移初始化', /CREATE TABLE IF NOT EXISTS schema_version/)
  verifyHotRollbackRecovery()
  verifyHotRollbackRecovery(true)
  verifyOlderSchemaMigrates()
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-preflight-close-'))
  try {
    const path = join(dir, 'preflight-close.db')
    writeFileSync(path, Buffer.alloc(32, 0x41))
    verifyDatabaseInitializationAndCloseErrors('只读预检', /^PRAGMA quick_check/, path)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  return checks
}
