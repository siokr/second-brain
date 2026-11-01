/**
 * 数据库入口：打开 + 迁移 + 仓储。主进程与验收脚本都走这里。
 * 注意：这个文件不 import electron，脚本可以脱离 GUI 直接跑。
 */
import { openDatabase, type Database } from './database'
import { migrate, type MigrateResult } from './migrations'
import { createRepositories, type Repositories } from '../repos'

export interface AppDatabase {
  db: Database
  repos: Repositories
  migration: MigrateResult
  close(): void
}

export function openAppDatabase(file: string): AppDatabase {
  const db = openDatabase(file)
  try {
    const migration = migrate(db)
    const repos = createRepositories(db)
    return { db, repos, migration, close: () => db.close() }
  } catch (err) {
    db.close()
    throw err
  }
}

export { openDatabase, migrate, createRepositories }
export type { Database, Repositories, MigrateResult }
