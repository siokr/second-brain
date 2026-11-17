import { compileVerification, verifyCompiled, withRestoredVerification } from './fixtures/s16-mutation-runner.mjs'

const [branches, entries, refs] = ['branches', 'entries', 'refs'].map((name) => `main/repos/${name}.ts`)

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw new Error(`找不到唯一变异点：${before}`)
  return source.replace(before, after)
}

// 把锁移到原来的写入位置，保留校验及写入本身，只引入等待锁前读取旧状态的竞态。
function delayLock(method, params, next, write) {
  return (source) => {
    const begin = `    ${method}: (${params}) => db.transaction(() => {\n`
    const suffix = next ? `,\n\n    ${next}` : '\n  }'
    const end = `\n    })${suffix}`
    const start = source.indexOf(begin)
    const stop = source.indexOf(end, start)
    if (start < 0 || stop < 0) throw new Error(`找不到变异方法：${method}`)
    const methodBody = replaceOnce(source.slice(start + begin.length, stop), write, `      return db.transaction(() => {\n${write}`)
    return source.slice(0, start) + `    ${method}(${params}) {\n${methodBody}\n      })\n    }${suffix}` + source.slice(stop + end.length)
  }
}

const activeSource = 'const source = moving ? findActiveBranch(db, current.primaryBranchId) : branch'
const mutations = [
  [branches, ['新建子分支'], delayLock('create', 'input', 'createTree', '      db.prepare(\n')],
  [branches, ['移动子分支'], delayLock('move', 'id, parentId', 'remove', "      db.prepare('UPDATE branch SET parent_id")],
  [entries, ['创建条目', '创建条目时密级已提高'], delayLock('create', 'input', 'get,', '      db.prepare(\n')],
  [entries, ['移动条目', '原地保存条目'], delayLock('update', 'id, patch', 'softDelete', '      if (keepHistory)')],
  [refs, ['新增旁支引用'], delayLock('add', 'input', 'get,', '      db.prepare(\n')],
  [refs, ['编辑旁支权重'], delayLock('setWeight', 'id, weightManual', 'setNote', "      db.prepare('UPDATE ref SET weight_manual")],
  [refs, ['编辑旁支备注'], delayLock('setNote', 'id, note', 'softDelete', "      db.prepare('UPDATE ref SET note")],
  [branches, ['删除时已有子分支', '删除时已有主条目', '删除时已有旁支引用'], (source) => {
    const delayed = replaceOnce(source, '  function remove(id: string): void {\n    db.transaction(() => {\n', '  function remove(id: string): void {\n')
    return replaceOnce(delayed, '      markDeleted(id)\n', '    db.transaction(() => {\n      markDeleted(id)\n')
  }],
  [branches, ['软删除时已有主条目'], (source) => replaceOnce(source, 'softDelete: remove', 'softDelete: markDeleted')],
  [branches, ['创建条目'], (source) => replaceOnce(source, 'SELECT * FROM branch WHERE id = :id AND deleted_at IS NULL', 'SELECT * FROM branch WHERE id = :id')],
  [entries, ['旧库条目源分支已软删除'], (source) => replaceOnce(source, activeSource, `const source = moving
        ? db.prepare('SELECT security FROM branch WHERE id = :id').get<{ security: SecurityLevel }>({ id: current.primaryBranchId })
        : branch`)],
  [entries, ['旧库条目源分支实质缺失'], (source) => replaceOnce(source, activeSource,
    'const source = (moving ? findActiveBranch(db, current.primaryBranchId) : branch) ?? branch')],
  [branches, ['分支移动到加密父级后重命名', '分支移动到加密父级后拒绝降级'],
    delayLock('update', 'id, patch', 'move', '      db.prepare(\n')],
  [branches, ['分支编辑时当前父级已软删除'], (source) => replaceOnce(source,
    '      if (current.parentId !== null && !parent) throw new Error(`parent branch not found: ${current.parentId}`)\n', '')],
  [entries, ['条目移动后删除扣减新分支权重'],
    delayLock('softDelete', 'id', null, "      db.prepare('UPDATE entry SET deleted_at")],
  [refs, ['重复取消旁支引用只扣一次权重'],
    delayLock('softDelete', 'id', null, "      db.prepare('UPDATE ref SET deleted_at")]
]

let caught = 0
const script = 'verify-s16-branch-race.js'
withRestoredVerification((withMutation) => {
  for (const [index, [file, cases, mutate]] of mutations.entries()) {
    withMutation(file, mutate, () => {
      compileVerification()
      const { status, output } = verifyCompiled(script, cases)
      const expected = cases.every((scenario) => output.includes(`✗ ${scenario}：`)) &&
        output.includes(`S16 分支引用并发验收：0/${cases.length} 个场景通过`)
      if (status !== 1 || !expected) throw new Error(`变异 ${index + 1} 未命中预期场景\n${output}`)
      console.log(`变异 ${index + 1}/${mutations.length}（${file}）\n${output.trimEnd()}`)
      caught++
    })
  }
})
const final = verifyCompiled(script)
console.log(final.output.trimEnd())
if (final.status !== 0) throw new Error('源码恢复后并发验收未通过')
console.log(`✅ S16 分支引用变异测试：${caught}/${mutations.length} 条变异如期变红，源码恢复后通过`)
