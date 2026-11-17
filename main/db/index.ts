/**
 * 数据库入口：打开 + 迁移 + 仓储。主进程与验收脚本都走这里。
 * 注意：这个文件不 import electron，脚本可以脱离 GUI 直接跑。
 */
import { closeAfterInitializationFailure, openDatabase, type Database } from './database'
import { migrate, type MigrateResult } from './migrations'
import { createRepositories, type Repositories, type EntryFieldCrypto } from '../repos'

export interface AppDatabase {
  db: Database
  repos: Repositories
  migration: MigrateResult
  close(): void
}

export interface OpenAppDatabaseOptions {
  /**
   * 加密适配器（S8.4）。不传 = 明文模式，既有测试与演示不受影响。
   *
   * 传的是**懒适配器**：它每次调用时才去取 Vault。
   * 因为 repos 在这里创建、而 Vault 需要 db 才能构造，顺序上互斥，
   * 传一个已经存在的 Vault 是做不到的。
   */
  crypto?: EntryFieldCrypto
}

export function openAppDatabase(file: string, options?: OpenAppDatabaseOptions): AppDatabase {
  const db = openDatabase(file)
  try {
    const migration = migrate(db)
    const repos = createRepositories(db, options?.crypto ? { crypto: options.crypto } : undefined)
    return { db, repos, migration, close: () => db.close() }
  } catch (initializationError) {
    closeAfterInitializationFailure(db, initializationError)
  }
}

export { openDatabase, migrate, createRepositories }
export type { Database, Repositories, MigrateResult, EntryFieldCrypto }
