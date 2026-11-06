/**
 * S13 建议树的变异测试。
 *
 * 这一层的错法都很安静：树建出来了、看着没问题，但节点被悄悄丢掉了、
 * 事务没兜住留了半个树、或者模型胡说的东西被原样写进了库。
 *
 * 用法：node scripts/mutate-s13.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const MUTATIONS = [
  {
    id: '① 不过滤空名字',
    bug: '没有名字的节点也收：侧栏里出现一行空白分支，点进去是空分支',
    file: 'main/ai/tree.ts',
    old: '      if (!name) {\n        droppedEmpty += 1\n        continue\n      }',
    new: '      if (!name) {\n        droppedEmpty += 1\n        name = "未命名"\n      }',
    expect: '① 空名字/非对象丢掉'
  },
  {
    id: '② 不去重',
    bug: '同层重名都留下：侧栏出现两个「工作」，条目分不清进哪个',
    file: 'main/ai/tree.ts',
    old: '      if (seen.has(name)) {\n        droppedDuplicate += 1\n        continue\n      }',
    new: '      if (seen.has(name)) {\n        droppedDuplicate += 1\n      }',
    expect: '① 空名字/非对象丢掉'
  },
  {
    id: '③ 名字里的换行不压平',
    bug: '直接用 trim：名字带换行时侧栏那一行被撑高',
    file: 'main/ai/tree.ts',
    old: "  const cleaned = value.replace(/\\s+/g, ' ').trim()",
    new: '  const cleaned = value.trim()',
    expect: '① 名字里的换行'
  },
  {
    id: '④ 丢弃节点时不记说明',
    bug: 'notes 空着：模型给了 13 个分支只用了 12 个，用户永远不知道',
    file: 'main/ai/tree.ts',
    old: "  if (droppedOver > 0) notes.push(`超过 ${TREE_LIMITS.maxNodes} 个上限，去掉了 ${droppedOver} 个`)",
    new: '  void droppedOver',
    expect: '② 超出节点数要说明'
  },
  {
    id: '⑤ 深度上限失效',
    bug: '任何深度都收：一棵 5 层的树把侧栏撑成一屏滚不完',
    file: 'main/ai/tree.ts',
    old: '        if (depth >= TREE_LIMITS.maxDepth) {',
    new: '        if (depth >= 99) {',
    expect: '② 超过 3 层的节点必须砍掉'
  },
  {
    id: '⑥ 节点数上限失效',
    bug: '多少节点都收：' + '模型凑数时整棵树变成 40 个分支',
    file: 'main/ai/tree.ts',
    old: '      if (total >= TREE_LIMITS.maxNodes) {',
    new: '      if (total >= 999) {',
    expect: '② 节点数上限 12'
  },
  {
    id: '⑦ 名字不截断',
    bug: '超长名字原样入库：节点宽度撑爆画布/侧栏',
    file: 'main/ai/tree.ts',
    old: '        name = name.slice(0, TREE_LIMITS.maxNameChars)',
    new: '        name = name.slice(0, 999)',
    expect: '② 超长名字截到上限'
  },
  {
    id: '⑧ 调模型失败不重试',
    bug: '第一次返回废话就直接报错：模型偶发抽风会变成用户的一次失败',
    file: 'main/ai/tree.ts',
    old: '  const retry = await client.complete([',
    new: '  if (true) throw new Error("AI 没有返回合法的树")\n  const retry = await client.complete([',
    expect: '④ 第一次是废话'
  },
  {
    id: '⑨ 重试到第三次',
    bug: '失败后多调一次：多花钱、多等一个 30 秒超时',
    file: 'main/ai/tree.ts',
    old: '  const retry = await client.complete([',
    new: '  void (await client.complete(base));\n  const retry = await client.complete([',
    expect: '④ 重试只允许一次'
  },
  {
    id: '⑩ 空树当成成功',
    bug: '模型返回 {"branches":[]} 也当结果：界面弹出一棵空树，用户以为 AI 建议了"什么都不建"',
    file: 'main/ai/tree.ts',
    old: '    if (normalized.tree.length > 0) return normalized',
    new: '    if (normalized.tree.length >= 0) return normalized',
    expect: '④ 空树当失败处理'
  },
  {
    id: '⑪ 入库不校验空树',
    bug: 'assertTreeShape 不拦空树：点确认后什么也没发生，界面还提示"建好了"',
    file: 'main/ai/tree.ts',
    old: "  if (tree.length === 0) throw new Error('这棵树是空的，至少留一个分支')",
    new: '  void tree',
    expect: '③ 空树不许入库'
  },
  {
    id: '⑫ createTree 不包事务',
    bug: '逐条 create：中途失败留下半棵树，用户得手工删',
    file: 'main/repos/branches.ts',
    old: '      db.transaction(() => {',
    new: '      ;((f: () => void) => f())(() => {',
    expect: '⑤ 中途失败要整体回滚'
  },
  {
    id: '⑬ 子分支 sort 从 1 开始',
    bug: '子分支序号和根分支共用一套编号：子分支从 1 起，顺序被别的层带跑',
    file: 'main/repos/branches.ts',
    old: '              sort: index\n            })',
    new: '              sort: parentId ? index + 1 : index\n            })',
    expect: '⑤ 子分支的 sort 在父节点内从 0 开始'
  },
  {
    id: '⑭ createTree 允许空树',
    bug: '空数组也当成功：调用方拿到 created=[] 却以为建好了',
    file: 'main/repos/branches.ts',
    old: "      if (roots.length === 0) throw new Error('这棵树是空的，至少留一个分支')",
    new: '      void roots',
    expect: '⑤ 空树不许入库'
  },
  {
    id: '⑮ 模板自己超限',
    bug: '起步模板加一层：没有 key 的用户反而拿到一棵不合规的树',
    file: 'main/ai/tree.ts',
    old: "          { name: '项目', children: [] },",
    new: "          { name: '项目', children: [{ name: '子项目', children: [{ name: '孙项目', children: [] }] }] },",
    expect: '⑤ 模板「工作」深度要在上限内'
  }
]

function run(cmd, args) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`找不到可执行文件 ${cmd}`)
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

function compile() {
  return run(process.execPath, [resolve(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.verify.json'])
}

function verify() {
  return run(process.execPath, [
    '--disable-warning=ExperimentalWarning',
    'out/verify/scripts/verify-s13.js'
  ])
}

let allGood = true
const summary = []

for (const m of MUTATIONS) {
  const path = resolve(ROOT, m.file)
  const original = readFileSync(path, 'utf8')

  if (!original.includes(m.old)) {
    console.log(`✗ ${m.id}：变异点找不到（源码已变），跳过`)
    allGood = false
    summary.push({ id: m.id, verdict: '变异点失配' })
    continue
  }

  writeFileSync(path, original.replace(m.old, () => m.new), 'utf8')
  try {
    const build = compile()
    if (!build.ok) {
      console.log(`⚠ ${m.id}：变异后编译失败，这不是有效证据`)
      console.log(`   ${(build.out.split('\n').find((l) => l.includes('error')) ?? '').trim()}`)
      allGood = false
      summary.push({ id: m.id, verdict: '编译失败（无效变异）' })
      continue
    }

    const result = verify()
    if (result.ok) {
      console.log(`✗ ${m.id}：放回 bug 后仍然全绿 —— 这条断言是假的`)
      allGood = false
      summary.push({ id: m.id, verdict: '仍然全绿（假断言）' })
    } else if (!result.out.includes(m.expect)) {
      console.log(`? ${m.id}：变红了，但不是预期的那条断言`)
      console.log(`   实际红在：${(result.out.split('\n').find((l) => l.includes('断言失败')) ?? '').trim()}`)
      summary.push({ id: m.id, verdict: '红在别的断言上' })
      allGood = false
    } else {
      console.log(`✓ ${m.id}：如期变红 — ${m.bug}`)
      console.log(`   ${(result.out.split('\n').find((l) => l.includes('断言失败')) ?? '').trim()}`)
      summary.push({ id: m.id, verdict: '如期变红' })
    }
  } finally {
    writeFileSync(path, original, 'utf8')
  }
}

const build = compile()
const restored = build.ok ? verify() : build

console.log('\n' + '─'.repeat(64))
for (const s of summary) console.log(`${s.verdict.padEnd(22)} ${s.id}`)
console.log('─'.repeat(64))

if (!restored.ok) {
  console.log('✗ 还原后仍未通过，源码可能没恢复干净')
  process.exitCode = 1
} else if (!allGood) {
  console.log('❌ 变异测试：有断言没被证明有效')
  process.exitCode = 1
} else {
  console.log(`✅ 变异测试：${MUTATIONS.length} 条变异全部如期变红，还原后全绿`)
  console.log(restored.out.trim().split('\n').pop())
}
