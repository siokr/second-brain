import { compileVerification, verifyCompiled, withRestoredVerification } from './fixtures/s16-mutation-runner.mjs'

const script = 'verify-s80.js'
const wal = "        this.raw.exec('PRAGMA journal_mode = WAL')"
const strictResult = "  if (integrity.length !== 1 || integrity[0]?.quick_check !== 'ok') {"
const preflightConnection = '  const raw = new DatabaseSync(file, { readOnly: true })'
const rollbackCode = 'initializationError.errcode === SQLITE_READONLY_ROLLBACK'
const recheck = '      if (needsHotRollback) checkDatabaseIntegrity(this.raw)'
const createRepositories = '    const repos = createRepositories(db, options?.crypto ? { crypto: options.crypto } : undefined)'
const mutations = [
  {
    file: 'main/db/database.ts',
    before: '    closeAfterInitializationFailure(raw, initializationError)',
    after: '    throw initializationError',
    expected: process.platform === 'win32'
      ? ['同一进程必须能立即删除损坏库', 'EBUSY: resource busy or locked, unlink']
      : ['打开损坏库失败后必须关闭原生连接']
  },
  {
    file: 'main/db/database.ts',
    before: '      closeAfterInitializationFailure(this.raw, initializationError)',
    after: '      throw initializationError',
    expected: ['连接初始化和关闭都失败时，必须同时报告两个错误']
  },
  {
    file: 'main/db/database.ts',
    before: [
      "    throw new AggregateError([initializationError, closeError], '数据库初始化失败，且无法关闭数据库连接', {",
      '      cause: initializationError',
      '    })'
    ].join('\n'),
    after: '    void initializationError\n    throw closeError',
    expected: ['连接初始化和关闭都失败时，必须同时报告两个错误']
  },
  {
    file: 'main/db/index.ts',
    before: 'import { closeAfterInitializationFailure, openDatabase, type Database }',
    after: 'import { openDatabase, type Database }',
    extra: ['    closeAfterInitializationFailure(db, initializationError)', '    db.close()\n    throw initializationError'],
    expected: ['仓储初始化与关闭同时失败时，必须报告两个错误']
  },
  {
    file: 'main/db/index.ts',
    before: createRepositories,
    after: [
      '    const repos = (() => {',
      '      try {',
      '        return createRepositories(db, options?.crypto ? { crypto: options.crypto } : undefined)',
      '      } catch (error) {',
      '        throw new Error(String(error))',
      '      }',
      '    })()'
    ].join('\n'),
    expected: ['仓储初始化失败且关闭成功时，必须抛出原始仓储错误']
  },
  {
    file: 'main/db/database.ts',
    before: '    const needsHotRollback = verifyExistingDatabase(file)\n',
    after: '',
    extra: [
      `${recheck}\n      if (file !== ':memory:') {\n${wal}`,
      `      if (file !== ':memory:') {\n${wal}\n        if (verifyExistingDatabase(file)) checkDatabaseIntegrity(this.raw)`
    ],
    expected: ['损坏库的 SHA-256 必须保持不变（corrupt-root-page.db）']
  },
  {
    file: 'main/db/database.ts',
    before: preflightConnection,
    after: '  const raw = new DatabaseSync(file)',
    expected: ['损坏库的 SHA-256 必须保持不变（corrupt-with-wal.db）']
  },
  {
    file: 'main/db/database.ts',
    before: rollbackCode,
    after: `${rollbackCode} + 1`,
    expected: ['Error: attempt to write a readonly database', 'verifyHotRollbackRecovery']
  },
  {
    file: 'main/db/database.ts',
    before: rollbackCode,
    after: `(${rollbackCode} || initializationError.errcode === 11)`,
    expected: ['损坏库只能进入只读预检，不能打开第二个连接尝试恢复']
  },
  {
    file: 'main/db/database.ts',
    before: recheck,
    after: "      if (needsHotRollback) this.raw.exec('SELECT name FROM sqlite_schema LIMIT 1')",
    expected: ['热回滚恢复后必须在写入初始化前复检']
  },
  {
    file: 'main/db/database.ts',
    before: "import { statSync } from 'node:fs'",
    after: "import { rmSync, statSync } from 'node:fs'",
    extra: [preflightConnection, [
      "  if (process.argv[1]?.endsWith('verify-s80.js') && file.endsWith('committed-wal.db')) {",
      '    rmSync(`${file}-wal`, { force: true })',
      '  }',
      preflightConnection
    ].join('\n')],
    expected: ['正常打开必须保留仅存于 WAL 的提交']
  },
  {
    file: 'main/db/database.ts',
    before: '    closeAfterInitializationFailure(raw, initializationError)',
    after: [
      '    const corrupt = initializationError instanceof Error &&',
      "      'errcode' in initializationError && initializationError.errcode === 11",
      '    const error = corrupt ? Object.assign(new Error(initializationError.message), initializationError) : initializationError',
      '    closeAfterInitializationFailure(raw, error)'
    ].join('\n'),
    expected: ['必须原样抛出 SQLite 初始化错误（corrupt-root-page.db）']
  },
  {
    file: 'main/db/database.ts',
    before: strictResult,
    after: "  if (integrity[0]?.quick_check !== 'ok') {",
    expected: ['预检没有恰好一行 ok 时，必须拒绝打开（Page 3 is damaged）']
  },
  {
    file: 'main/db/database.ts',
    before: strictResult,
    after: "  if (integrity.length && (integrity.length !== 1 || integrity[0]?.quick_check !== 'ok')) {",
    expected: ['预检没有恰好一行 ok 时，必须拒绝打开（未返回结果）']
  }
]

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw new Error(`找不到唯一变异点：${before}`)
  return source.replace(before, after)
}

withRestoredVerification((withMutation) => {
  for (const [index, { file, before, after, extra, expected }] of mutations.entries()) {
    withMutation(file, (source) => {
      const mutated = replaceOnce(source, before, after)
      return extra ? replaceOnce(mutated, ...extra) : mutated
    }, () => {
      compileVerification()
      const { status, output } = verifyCompiled(script)
      if (status !== 1 || !expected.every((message) => output.includes(message))) {
        throw new Error(`变异 ${index + 1} 未命中预期断言\n${output}`)
      }
      console.log(`变异 ${index + 1}/${mutations.length}（${file}）`)
      console.log(output.trimEnd())
    })
  }
})

const final = verifyCompiled(script)
console.log(final.output.trimEnd())
if (final.status !== 0) throw new Error('源码恢复后 S8.0 验收未通过')
console.log(`✅ S8.0 变异测试：${mutations.length}/${mutations.length} 条变异如期变红，源码恢复后通过`)
