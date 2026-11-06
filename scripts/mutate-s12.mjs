/**
 * S12 关系视图的变异测试。
 *
 * 布局的错法都长得像"画是画出来了"：节点叠在一起、父节点不在子节点上方、
 * 加密分支锁着时整块消失、条目数被 200 上限截断。这些不报错，只是慢慢变得不可信。
 *
 * 用法：node scripts/mutate-s12.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const MUTATIONS = [
  {
    id: '① 布局加随机抖动',
    bug: '坐标掺 Math.random：同一个库每次打开长得不一样，靠位置记东西就废了',
    file: 'main/graph/layout.ts',
    old: '      const center = left + slot / 2\n      nodes.push({',
    new: '      const center = left + slot / 2 + Math.random()\n      nodes.push({',
    expect: '① 同一份输入两次布局结果必须完全一致'
  },
  {
    id: '② 兄弟间距算成负的',
    bug: '推进量减去 gapX：同层节点重叠 18px',
    file: 'main/graph/layout.ts',
    old: '        cursor += (subtreeWidth.get(kid.id) ?? 0) + LAYOUT.gapX',
    new: '        cursor += (subtreeWidth.get(kid.id) ?? 0) - LAYOUT.gapX',
    expect: '② 节点不能重叠'
  },
  {
    id: '③ bounds 只包到节点中心',
    bug: 'maxX 用 node.x 而不是右边缘：右边的字被 SVG 裁掉',
    file: 'main/graph/layout.ts',
    old: '    maxX = Math.max(maxX, node.x + node.width / 2)',
    new: '    maxX = Math.max(maxX, node.x)',
    expect: '② 所有节点必须落在 bounds 里'
  },
  {
    id: '④ 父节点不居中于子节点',
    bug: '用节点自己的宽度算中心：父节点偏左，看上去像"挂错父级"',
    file: 'main/graph/layout.ts',
    old: '      const center = left + slot / 2',
    new: '      const center = left + nodeWidth(self.name) / 2',
    expect: '③ 父节点必须居中于子节点整体'
  },
  {
    id: '⑤ 层间不拉开距离',
    bug: '层的 y 用 nodeHeight 而不是 nodeHeight+gapY：上下层贴着',
    file: 'main/graph/layout.ts',
    old: '        y: roleY + depth * (LAYOUT.nodeHeight + LAYOUT.gapY),',
    new: '        y: roleY + depth * LAYOUT.nodeHeight,',
    expect: '垂直间距必须是一层'
  },
  {
    id: '⑥ 画自引用',
    bug: '不跳过 from===to：分支里放一个自己条目，图上多出一条自环',
    file: 'main/graph/layout.ts',
    old: '    if (from === to) continue',
    new: '    if (false) continue',
    expect: '⑤ 不允许画自己连自己的线'
  },
  {
    id: '⑦ 指向已删条目的引用不计数',
    bug: '跳过了但不加 skippedRefs：用户以为库里就这么多关系',
    file: 'main/graph/layout.ts',
    old: '      skippedRefs += 1',
    new: '      void 0',
    expect: '⑤ 只有指向已删条目的那条算跳过'
  },
  {
    id: '⑧ 加密分支不标锁',
    bug: 'locked 恒为 false：加密分支看起来和明文分支一样，点进去才发现看不到',
    file: 'main/graph/layout.ts',
    old: '        locked: input.encryptedBranches.has(branchId)',
    new: '        locked: false',
    expect: '⑥ 加密分支节点要标锁'
  },
  {
    id: '⑨ 锁定时把加密分支整块藏掉',
    bug: '锁定就不画加密节点：用户以为分支被删了',
    file: 'main/graph/layout.ts',
    old: '      const center = left + slot / 2\n      nodes.push({',
    new: '      const center = left + slot / 2\n      if (input.locked && input.encryptedBranches.has(branchId)) return center\n      nodes.push({',
    expect: '⑥ 锁定时图的结构不能少节点'
  },
  {
    id: '⑩ 条目数被 200 上限截断',
    bug: '用 listByBranch().length 当条目数：大分支永远显示 200',
    file: 'main/graph/index.ts',
    old: '    entryCounts.set(branch.id, repos.entries.countByBranch(branch.id))',
    new: '    entryCounts.set(branch.id, repos.entries.listByBranch(branch.id).length)',
    expect: '⑦ 图上的条目数必须是 205'
  },
  {
    id: '⑪ countByBranch 把软删的也算上',
    bug: 'COUNT 漏了 deleted_at 过滤：删掉的条目还在图上的数字里',
    file: 'main/repos/entries.ts',
    old: '            WHERE primary_branch_id = :branchId AND deleted_at IS NULL`',
    new: '            WHERE primary_branch_id = :branchId`',
    expect: '⑦ countByBranch 必须数出 205 条'
  },
  {
    id: '⑫ 锁定时塞占位串当标题',
    bug: "entryTitles 塞「▣ 已加密」：占位符会顺着数据流跑到悬停/导出里当真正标题",
    file: 'main/graph/index.ts',
    old: '      continue\n    }\n    entryTitles.set(entry.id, entry.title)',
    new:
      "      entryTitles.set(entry.id, '▣ 已加密')\n      continue\n    }\n    entryTitles.set(entry.id, entry.title)",
    expect: '⑥ 锁定时标题是 null'
  },
  {
    id: '⑬ 引用指向已删条目不解释',
    bug: 'skippedRefs>0 时不拼进 message：线上悄悄少了，界面只报"3 条引用连线"',
    file: 'main/graph/index.ts',
    old: '  if (layout.skippedRefs > 0) {\n    parts.push(`${layout.skippedRefs} 条引用指向已删条目，未画`)\n  }',
    new: '  void layout',
    expect: '⑧ 消息要说明有几条没画'
  },
  {
    id: '⑭ 节点宽度不夹上限',
    bug: '去掉 Math.min(220)：长名字把节点拉成横向溢出',
    file: 'main/graph/layout.ts',
    old: '  return Math.max(72, Math.min(220, 22 + units * 7))',
    new: '  return Math.max(72, 22 + units * 7)',
    expect: '超长名字必须夹在上限 220'
  },
  {
    id: '⑮ 锁定时不画引用连线',
    bug: '锁定就把 refs 当空的：加密分支的旁支关系整片消失，用户以为没关联',
    file: 'main/graph/index.ts',
    old: '  const refs = branches.flatMap((branch) =>',
    new: '  const refs = (vaultLocked ? ([] as Branch[]) : branches).flatMap((branch) =>',
    expect: '⑥ 锁定时引用连线'
  },
  {
    id: '⑯ 分支节点丢掉角色色',
    bug: '只给角色节点上色，分支节点恒 null：同一角色在图里和左栏两个颜色',
    file: 'main/graph/layout.ts',
    old: '        color: role.color,',
    new: '        color: null,',
    expect: '⑥ 分支节点继承角色的自定义色'
  },
  {
    id: '⑰ 角色全部从 x=0 开始（退回竖着堆）',
    bug: '每列不复用上一列的宽度：三个角色的树叠在同一个横向位置，互相插进对方',
    file: 'main/graph/layout.ts',
    old: '    cursorX = columnLeft + roleWidth + LAYOUT.roleGapX',
    new: '    cursorX = columnLeft',
    expect: '② 角色按顺序从左到右排'
  },
  {
    id: '⑱ 角色顺序不兜底（同毫秒创建就乱序）',
    bug: 'ORDER BY 只到 created_at：同一毫秒建的角色顺序由 SQLite 行序决定，每次打开可能不同',
    file: 'main/repos/roles.ts',
    old: 'ORDER BY sort ASC, created_at ASC, id ASC',
    new: 'ORDER BY sort ASC, created_at ASC',
    expect: '⑧ sort 和创建时间都相同 → 角色顺序必须按 id 兜底'
  },
  {
    id: '⑲ 分支顺序不兜底',
    bug: 'listByRole 缺 id 兜底：同一层分支的顺序会随行序变，树和图都跟着跳',
    file: 'main/repos/branches.ts',
    old: 'SELECT * FROM branch WHERE role_id = :roleId AND deleted_at IS NULL ORDER BY sort ASC, created_at ASC, id ASC',
    new: 'SELECT * FROM branch WHERE role_id = :roleId AND deleted_at IS NULL ORDER BY sort ASC, created_at ASC',
    expect: '⑧ sort 和创建时间都相同 → 分支顺序也必须按 id 兜底'
  },
  {
    id: '⑳ 新建角色一律 sort=0',
    bug: '默认 sort 用 0：用户按顺序建的三个角色显示成随机排列',
    file: 'main/repos/roles.ts',
    old: '          sort: Number(next),',
    new: '          sort: Number(next) * 0,',
    expect: '⑧ 不传 sort → 角色按创建顺序排'
  },
  {
    id: '㉑ 新建分支一律 sort=0',
    bug: '同级分支挤在同一个 sort 上：树里的兄弟顺序是随机的',
    file: 'main/repos/branches.ts',
    old: '          sort: Number(next),',
    new: '          sort: Number(next) * 0,',
    expect: '⑧ 不传 sort → 同级分支按创建顺序排'
  },
  {
    id: '㉒ 子分支排序跟着全局最大走',
    bug: 'sort 取全表 MAX 而不是同级 MAX：子分支的序号被别的层带跑',
    file: 'main/repos/branches.ts',
    old: '              WHERE role_id = :roleId AND parent_id IS :parentId AND deleted_at IS NULL`',
    new: '              WHERE role_id = :roleId AND (parent_id IS :parentId OR 1 = 1) AND deleted_at IS NULL`',
    expect: '⑧ 子分支的 sort 在父节点内从 0 开始'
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
    'out/verify/scripts/verify-s12.js'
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
