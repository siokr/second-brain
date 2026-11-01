/**
 * 数据库薄封装（D28）。
 *
 * 目的只有一个：把"用哪个 SQLite 驱动"关在这一个文件里。
 * 现在底下是 Node/Electron 内置的 `node:sqlite`；S8 接加密时要换成带 SQLCipher 的驱动
 * （或退化为字段级加密），届时只改这里，仓储层与业务代码不动。
 *
 * 注意：这一层不许 import electron，否则验收脚本没法脱离 GUI 跑。
 */
import { DatabaseSync } from 'node:sqlite'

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

class SqliteDatabase implements Database {
  readonly file: string
  private readonly raw: DatabaseSync
  private depth = 0

  constructor(file: string) {
    this.file = file
    this.raw = new DatabaseSync(file)
    this.raw.exec('PRAGMA foreign_keys = ON')
    this.raw.exec('PRAGMA busy_timeout = 5000')
    if (file !== ':memory:') {
      // :memory: 下 WAL 无意义，SQLite 会直接返回 memory
      this.raw.exec('PRAGMA journal_mode = WAL')
      this.raw.exec('PRAGMA synchronous = NORMAL')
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
