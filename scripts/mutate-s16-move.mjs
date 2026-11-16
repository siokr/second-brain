import { compileVerification, verifyCompiled, withRestoredVerification } from './fixtures/s16-mutation-runner.mjs'

const vault = 'main/crypto/vault.ts'
const mutations = [
  { name: '忽略当前字段损坏', from: 'if (moving) parseMoveFields(current.fields)', to: 'void current.fields', expect: 'entry 字段损坏时拒绝移动' },
  { name: '忽略历史字段损坏', from: 'parseMoveFields(row.fields)', to: 'void row.fields', expect: 'history 字段损坏时拒绝移动' },
  { name: '锁定时允许旧明文移动', from: '!requireCrypto().isUnlocked()) {', to: '(!moving && !requireCrypto().isUnlocked())) {', expect: '旧明文敏感条目锁定时拒绝移动' },
  { name: '当前空值误判为锁定', from: 'const opened = crypto.openValue(branchId, entryId, key, stored)\n        if (opened === undefined) locked = true', to: 'const opened = crypto.openValue(branchId, entryId, key, stored)\n        if (opened === null || opened === undefined) locked = true', expect: '当前合法空值可读取' },
  { name: '历史空值误判为锁定', from: 'const opened = crypto.openValue(branchId, row.entryId, key, stored)\n        if (opened === undefined) locked = true', to: 'const opened = crypto.openValue(branchId, row.entryId, key, stored)\n        if (opened === null || opened === undefined) locked = true', expect: '历史合法空值可读取' },
  { name: '跳过普通历史重写', from: "db.prepare('UPDATE entry_history SET title = :title, body_md = :bodyMd, fields = :fields WHERE id = :id')", to: "if (Object.values(view.fields).includes(null)) db.prepare('UPDATE entry_history SET title = :title, body_md = :bodyMd, fields = :fields WHERE id = :id')", expect: '加密目标原始行不含明文' },
  {
    name: '源权重提前写入事务外',
    from: '    update: (id, patch) => db.transaction(() => {',
    to: `    update(id, patch) {
      const prior = getRaw(id)
      if (prior && patch.primaryBranchId !== undefined && patch.primaryBranchId !== prior.primaryBranchId) {
        weights.addRefIn('branch', prior.primaryBranchId, -1)
      }
      return db.transaction(() => {`,
    end: '\n    }),\n\n    softDelete:',
    close: '\n      })\n    },\n\n    softDelete:',
    remove: "        weights.addRefIn('branch', current.primaryBranchId, -1)\n",
    expect: 'entry 字段损坏全部回滚'
  },
  {
    name: '重试时复用已回滚的分支密钥',
    file: vault,
    from: `    if (cached) {
      if (cached.wrapped === wrapped) return cached.key
      cached.key.fill(0)
      this.branchKeys.delete(branchId)
    }`,
    to: '    if (cached) return cached.key',
    expect: '失败后重试时重新落盘分支密钥'
  },
  {
    name: '只从缓存移除失配密钥',
    file: vault,
    from: '      cached.key.fill(0)\n',
    to: '',
    expect: '替换缓存时已擦除回滚的分支密钥'
  },
  {
    name: '条件写输掉竞争时遗留候选密钥',
    file: vault,
    from: 'if (this.branchKeys.get(branchId)?.key !== key) key.fill(0)',
    to: 'if (!this.branchKeys.has(branchId)) key.fill(0)',
    expect: '条件写竞争未采用的候选分支密钥已擦除'
  },
  {
    name: '条件写抛错时遗留候选密钥',
    file: vault,
    from: 'if (this.branchKeys.get(branchId)?.key !== key) key.fill(0)',
    to: 'if (this.branchKeys.has(branchId) && this.branchKeys.get(branchId)?.key !== key) key.fill(0)',
    expect: '条件写失败的候选分支密钥已擦除'
  }
]
const script = 'verify-s16-move.js'
withRestoredVerification((withMutation) => {
  for (const mutation of mutations) {
    const target = mutation.file ?? 'main/repos/entries.ts'
    withMutation(target, (source) => {
      if ([mutation.from, mutation.remove, mutation.end].some((part) => part && !source.includes(part))) {
        throw new Error(`找不到变异点：${mutation.name}`)
      }
      let modified = source.replace(mutation.from, mutation.to)
      if (mutation.remove) modified = modified.replace(mutation.remove, '')
      if (mutation.end) modified = modified.replace(mutation.end, mutation.close)
      return modified
    }, () => {
      compileVerification()
      const { status, output } = verifyCompiled(script)
      const assertion = output.split(/\r?\n/).find((line) =>
        line.startsWith('Error: 断言失败：') && line.includes(mutation.expect))
      if (status !== 1 || !assertion) throw new Error(`未捕获变异：${mutation.name}\n${output}`)
      console.log(`✓ ${mutation.name}\n${assertion}`)
    })
  }
})
const final = verifyCompiled(script)
console.log(final.output.trimEnd())
if (final.status !== 0) throw new Error('源码恢复后移动验收未通过')
console.log(`✅ S16 变异测试：${mutations.length} 条全部如期变红，源码已恢复并回绿`)




