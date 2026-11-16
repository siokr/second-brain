import { mock } from 'node:test'
import { openDatabase, type Database } from '../../main/db'
import { Vault, VaultStore } from '../../main/crypto/vault'

export async function checkUnusedBranchKeys(
  db: Database,
  store: VaultStore,
  password: string,
  raceBranchId: string,
  blockedBranchId: string,
  equal: (actual: unknown, expected: unknown, message: string) => void
): Promise<void> {
  const concurrentDb = openDatabase(db.file)
  const winner = new Vault(store, concurrentDb)
  const contender = new Vault(store, {
    file: db.file,
    close: () => db.close(),
    exec: (sql) => db.exec(sql),
    transaction: (run) => db.transaction(run),
    prepare: (sql) => {
      const statement = db.prepare(sql)
      if (!sql.includes('UPDATE branch SET crypto_ref')) return statement
      return {
        ...statement,
        run: (params) => {
          // 在真实条件写之前提交另一连接的分支密钥，保证第一把候选密钥输掉竞争。
          if (params?.id === raceBranchId) winner.ensureBranchKey(raceBranchId)
          return statement.run(params)
        }
      }
    }
  })
  // 保留真实随机生成的 Buffer 引用，检查 Vault 何时擦除它们。
  const keys = require('../../main/crypto/keys') as typeof import('../../main/crypto/keys')
  const generate = keys.newBranchKey
  const generated: Buffer[] = []
  const track = mock.method(keys, 'newBranchKey', () => {
    const key = generate()
    generated.push(key)
    return key
  })
  try {
    await winner.unlock(password)
    await contender.unlock(password)
    const used = contender.ensureBranchKey(raceBranchId)
    equal(generated.length, 2, '两个连接各生成一把候选分支密钥')
    equal(used.equals(generated[1]!), true, '条件写冲突后采用已落盘的分支密钥')
    equal(generated[0]?.every((byte) => byte === 0), true, '条件写竞争未采用的候选分支密钥已擦除')

    let busy = false
    db.exec('PRAGMA busy_timeout = 0')
    try {
      concurrentDb.transaction(() => {
        try {
          contender.ensureBranchKey(blockedBranchId)
        } catch (error) {
          if (!(error instanceof Error) || !('errcode' in error) || error.errcode !== 5) throw error
          busy = true
        }
      })
    } finally {
      db.exec('PRAGMA busy_timeout = 5000')
    }
    equal(busy, true, '另一连接持锁时条件写因 SQLITE_BUSY 失败')
    equal(generated.length, 3, '条件写失败前已生成候选分支密钥')
    equal(generated[2]?.every((byte) => byte === 0), true, '条件写失败的候选分支密钥已擦除')
  } finally {
    track.mock.restore()
    contender.lock()
    winner.lock()
    for (const key of generated) key.fill(0)
    concurrentDb.close()
  }
}
