/**
 * 数据库薄封装（D28）。
 *
 * 目的只有一个：把"用哪个 SQLite 驱动"关在这一个文件里。
 * 现在底下是 Node/Electron 内置的 `node:sqlite`；S8 接加密时要换成带 SQLCipher 的驱动
 * （或退化为字段级加密），届时只改这里，仓储层与业务代码不动。
 *
 * 注意：这一层不许 import electron，否则验收脚本没法脱离 GUI 跑。
 */
import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const BUSY_TIMEOUT_PRAGMA = 'PRAGMA busy_timeout = 5000'
const SQLITE_READONLY_ROLLBACK = 776

export type SqlValue = string | number | bigint | null | Uint8Array
export type Params = Record<string, SqlValue>
export type Row = Record<string, unknown>

export interface Statement {
  run(params?: Params): { changes: number; lastInsertRowid: number | bigint }
  get<T = Row>(params?: Params): T | undefined
  all<T = Row>(params?: Params): T[]
}

export interface Database {
  readonly file: string
  exec(sql: string): void
  prepare(sql: string): Statement
  /** 同步事务；支持嵌套（内层用 SAVEPOINT） */
  transaction<T>(fn: () => T): T
  close(): void
}

interface RawStatement {
  run(params?: Params): { changes: number; lastInsertRowid: number | bigint }
  get(params?: Params): unknown
  all(params?: Params): unknown[]
}

/** node:sqlite 把"没传参数"和"传了 undefined"当成两件事，必须显式区分 */
function args(params: Params | undefined): [Params] | [] {
  return params === undefined ? [] : [params]
}

function closeFailedConnection(db: Pick<Database, 'close'>, initializationError: unknown): void {
  try {
    db.close()
  } catch (closeError) {
    throw new AggregateError([initializationError, closeError], '数据库初始化失败，且无法关闭数据库连接', {
      cause: initializationError
    })
  }
}

export function closeAfterInitializationFailure(db: Pick<Database, 'close'>, initializationError: unknown): never {
  closeFailedConnection(db, initializationError)
  throw initializationError
}

function checkDatabaseIntegrity(raw: DatabaseSync): void {
  const integrity = raw.prepare('PRAGMA quick_check').all()
  if (integrity.length !== 1 || integrity[0]?.quick_check !== 'ok') {
    const detail = integrity.map((row) => row.quick_check).join('\n')
    throw new Error(`SQLite 完整性检查失败（PRAGMA quick_check）：${detail || '未返回结果'}`)
  }
}

/** 先只读验证。返回 true 时，SQLite 需要在可写连接上完成热日志回滚。 */
function verifyExistingDatabase(file: string): boolean {
  if (file === ':memory:' || !statSync(file, { throwIfNoEntry: false })?.size) return false

  // 可写连接关闭时可能把已有 WAL 写回主库。先用只读连接验证，再打开可写连接。
  const raw = new DatabaseSync(file, { readOnly: true })
  try {
    raw.exec(BUSY_TIMEOUT_PRAGMA)
    checkDatabaseIntegrity(raw)
  } catch (initializationError) {
    if (initializationError instanceof Error && 'code' in initializationError && initializationError.code === 'ERR_SQLITE_ERROR' &&
        'errcode' in initializationError && initializationError.errcode === SQLITE_READONLY_ROLLBACK) {
      closeFailedConnection(raw, initializationError)
      return true
    }
    closeAfterInitializationFailure(raw, initializationError)
  }
  raw.close()
  return false
}

class SqliteDatabase implements Database {
  readonly file: string
  private readonly raw: DatabaseSync
  private depth = 0

  constructor(file: string) {
    this.file = file
    const needsHotRollback = verifyExistingDatabase(file)
    this.raw = new DatabaseSync(file)
    try {
      this.raw.exec('PRAGMA foreign_keys = ON')
      this.raw.exec(BUSY_TIMEOUT_PRAGMA)
      // quick_check 的读取会触发 SQLite 的标准热日志回滚，然后检查恢复后的状态。
      if (needsHotRollback) checkDatabaseIntegrity(this.raw)
      if (file !== ':memory:') {
        this.raw.exec('PRAGMA journal_mode = WAL')
        this.raw.exec('PRAGMA synchronous = NORMAL')
      }
    } catch (initializationError) {
      closeAfterInitializationFailure(this.raw, initializationError)
    }
  }

  exec(sql: string): void {
    this.raw.exec(sql)
  }

  prepare(sql: string): Statement {
    const stmt = this.raw.prepare(sql) as unknown as RawStatement
    return {
      run: (params?: Params) => stmt.run(...args(params)),
      get: <T = Row>(params?: Params) => stmt.get(...args(params)) as T | undefined,
      all: <T = Row>(params?: Params) => stmt.all(...args(params)) as T[]
    }
  }

  transaction<T>(fn: () => T): T {
    const savepoint = `sp_${this.depth}`
    const outer = this.depth === 0
    this.raw.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`)
    this.depth += 1
    try {
      const result = fn()
      this.depth -= 1
      this.raw.exec(outer ? 'COMMIT' : `RELEASE ${savepoint}`)
      return result
    } catch (err) {
      this.depth -= 1
      this.raw.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`)
      throw err
    }
  }

  close(): void {
    this.raw.close()
  }
}

export function openDatabase(file: string): Database {
  return new SqliteDatabase(file)
}
