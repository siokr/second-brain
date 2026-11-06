/**
 * S13 验收：首次启动 AI 建议树（D23：新建角色 → AI 给一棵可改的树 → 用户确认）。
 *
 * 判据：
 *   ① 模型输出必须被「收敛」成合法形状：markdown 包裹、多余字段、
 *      别名键（title/label、subs/branches）、空名字、重名都要能吸收
 *   ② 硬上限（深度 3 / 12 个节点 / 20 字）超了就截断，**并且要告诉用户**
 *      （notes 非空）——静默丢节点比报错更糟
 *   ③ 解析失败重试一次；两次都拿不到可用树才报错，不猜
 *   ④ 用户没点确认 → 库里一条分支都不能多
 *   ⑤ 确认后：父子关系、兄弟顺序（sort = 同级序号）、一次事务全成或全不成
 *   ⑥ 内置起步模板本身也得过同一套上限（不能模板自己就不合法）
 *
 * 全程用注入的假 client，不需要真 API key。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import type { ChatClient, ChatMessage } from '../main/ai/client'
import {
  TREE_LIMITS,
  TREE_TEMPLATES,
  assertTreeShape,
  buildTreeMessages,
  countTree,
  normalizeTree,
  suggestTree,
  treeDepth
} from '../main/ai/tree'
import { parseJsonObject } from '../main/ai/extract'
import { parseJsonValue } from '../main/ai/json'
import type { ProposedBranchNode } from '../shared/ai'

let checks = 0

function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

/** 假 client：按顺序回放预设的回答，并记下被调了几次 */
function scriptedClient(answers: string[]): ChatClient & { calls: number; last: ChatMessage[] } {
  const counter = { calls: 0, last: [] as ChatMessage[] }
  return {
    get calls() {
      return counter.calls
    },
    get last() {
      return counter.last
    },
    async complete(messages: ChatMessage[]): Promise<string> {
      counter.last = messages
      const answer = answers[Math.min(counter.calls, answers.length - 1)]
      counter.calls += 1
      return answer ?? ''
    }
  }
}

const names = (nodes: ProposedBranchNode[]): string[] => nodes.map((node) => node.name)

async function main(): Promise<void> {
  /* ══════════════════════════════════════════════════════
   * A. 收敛：模型给什么都要变成合法树
   * ══════════════════════════════════════════════════════ */
  {
    /* ① markdown 包裹 + 前后废话 */
    const wrapped = '好的，这是你要的树：\n```json\n{"branches":[{"name":"工作","children":[]}]}\n```\n希望有帮助'
    const parsed = normalizeTree(parseJsonValue(wrapped))
    equal(names(parsed.tree), ['工作'], '① 能容忍 ```json 包裹和前后废话')
    equal(parsed.notes, [], '① 干净的输入不该产生说明')

    /* ① 别名键：title / label、subs / branches */
    const aliased = normalizeTree({
      tree: [
        { title: '工作', subs: [{ label: '项目', children: [] }] },
        { name: '生活', branches: [{ name: '日常', children: [] }] }
      ]
    })
    equal(
      aliased.tree.map((node) => [node.name, names(node.children)]),
      [['工作', ['项目']], ['生活', ['日常']]],
      '① 顶层 tree / 节点 title·label / 子节点 subs·branches 都要认'
    )

    /* ① 直接给数组（模型有时省略外层对象） */
    equal(names(normalizeTree([{ name: '甲', children: [] }]).tree), ['甲'], '① 顶层是数组也能认')

    /* ① 空名字、非对象、重名 */
    const messy = normalizeTree({
      branches: [
        { name: '   ', children: [] },
        { children: [] },
        'not-a-node',
        { name: '工作', children: [] },
        { name: '工作', children: [] },
        { name: ' 工作 ', children: [] }
      ]
    })
    equal(names(messy.tree), ['工作'], '① 空名字/非对象丢掉，重名（含空白差异）只留第一个')
    assert(
      messy.notes.some((n) => n.includes('没有名字')),
      `① 丢掉空名字要有说明：${messy.notes.join(' / ')}`
    )
    assert(
      messy.notes.some((n) => n.includes('重名')),
      `① 去重要有说明：${messy.notes.join(' / ')}`
    )

    /* 名字里的换行压成空格（否则侧栏一行被撑开） */
    equal(
      names(normalizeTree({ branches: [{ name: '工作\n  项目', children: [] }] }).tree),
      ['工作 项目'],
      '① 名字里的换行/多空格要压成一个空格'
    )
  }

  /* ══════════════════════════════════════════════════════
   * B. 硬上限：超了要截断，而且要说出来
   * ══════════════════════════════════════════════════════ */
  {
    /* ② 深度：第 4 层整支丢掉 */
    const deep = {
      branches: [
        {
          name: 'L1',
          children: [
            { name: 'L2', children: [{ name: 'L3', children: [{ name: 'L4', children: [] }] }] }
          ]
        }
      ]
    }
    const deepResult = normalizeTree(deep)
    const levels: string[] = []
    const walk = (nodes: ProposedBranchNode[], d: number): void => {
      for (const node of nodes) {
        levels.push(`${node.name}@${d}`)
        walk(node.children, d + 1)
      }
    }
    walk(deepResult.tree, 1)
    equal(levels, ['L1@1', 'L2@2', 'L3@3'], `② 超过 ${TREE_LIMITS.maxDepth} 层的节点必须砍掉`)
    assert(
      deepResult.notes.some((n) => n.includes('层')),
      `② 砍掉深层节点要说明：${deepResult.notes.join(' / ')}`
    )

    /* ② 节点数：13 个只留 12 */
    const many = Array.from({ length: 13 }, (_, i) => ({ name: `B${i}`, children: [] }))
    const manyResult = normalizeTree({ branches: many })
    equal(manyResult.tree.length, TREE_LIMITS.maxNodes, `② 节点数上限 ${TREE_LIMITS.maxNodes}`)
    assert(
      manyResult.notes.some((n) => n.includes('上限')),
      `② 超出节点数要说明：${manyResult.notes.join(' / ')}`
    )

    /* ② 名字长度 */
    const longName = '一'.repeat(40)
    const clipped = normalizeTree({ branches: [{ name: longName, children: [] }] })
    equal(clipped.tree[0]!.name.length, TREE_LIMITS.maxNameChars, '② 超长名字截到上限')
    assert(
      clipped.notes.some((n) => n.includes('截断')),
      `② 截断要说明：${clipped.notes.join(' / ')}`
    )

    /* ② 空树不是错，但调用方要能看出是空的 */
    equal(normalizeTree({ branches: [] }).tree, [], '② 空树返回空数组，不抛错')
    equal(normalizeTree(null).tree, [], '② 非对象输入（null）也返回空数组，不炸')
    equal(normalizeTree({ branches: 'not-an-array' }).tree, [], '② 子节点不是数组时按空处理')
  }

  /* ══════════════════════════════════════════════════════
   * C. 入库前校验：界面上传回来的树也要过
   * ══════════════════════════════════════════════════════ */
  {
    let threw = false
    try {
      assertTreeShape({ branches: [] })
    } catch {
      threw = true
    }
    assert(threw, '③ 空树不许入库')

    threw = false
    try {
      assertTreeShape({ branches: [{ name: '  ', children: [] }] })
    } catch {
      threw = true
    }
    assert(threw, '③ 只有空名字的树不许入库')

    /* 正常树原样通过，且被收敛过（去重/截断） */
    const ok = assertTreeShape({
      branches: [{ name: '工作', children: [{ name: '项目', children: [] }] }]
    })
    equal(ok.map((n) => [n.name, names(n.children)]), [['工作', ['项目']]], '③ 合法树原样通过')
    equal(countTree(ok), 2, '③ 节点计数含子节点')
    equal(treeDepth(ok), 2, '③ 深度按层算')
  }

  /* ══════════════════════════════════════════════════════
   * D. 调模型：解析失败重试一次，两次都不行就报错
   * ══════════════════════════════════════════════════════ */
  {
    /* prompt 里要带上角色名和用户描述，否则模型只能瞎猜 */
    const messages = buildTreeMessages('社畜', '我工作日的一天')
    const text = messages.map((m) => m.content).join('\n')
    assert(text.includes('社畜'), '④ prompt 要带角色名')
    assert(text.includes('我工作日的一天'), '④ prompt 要带用户描述')
    assert(text.includes(String(TREE_LIMITS.maxNodes)), '④ prompt 里要写清节点上限')

    /* 第一次就成功 → 只调一次 */
    const first = scriptedClient(['{"branches":[{"name":"工作","children":[]}]}'])
    const one = await suggestTree({ client: first, roleName: '社畜' })
    equal(names(one.tree), ['工作'], '④ 第一次就合法 → 直接用')
    equal(first.calls, 1, '④ 第一次成功就不该重试')

    /* 第一次给废话，第二次合法 → 重试一次后成功。
     * 这里用 try/catch 包起来再断言，而不是直接 await：
     * 「没重试」的实现会在这里抛错，如果放任它抛，测试挂掉时只能看到
     * 一句异常，看不出是哪条判据没守住。 */
    const retrying = scriptedClient(['抱歉我不能这么做', '{"branches":[{"name":"工作","children":[]}]}'])
    let retried: Awaited<ReturnType<typeof suggestTree>> | null = null
    try {
      retried = await suggestTree({ client: retrying, roleName: '社畜' })
    } catch {
      retried = null
    }
    equal(
      names(retried?.tree ?? []),
      ['工作'],
      '④ 第一次是废话 → 重试后拿到树'
    )
    equal(retrying.calls, 2, '④ 重试只允许一次')

    /* 两次都不行 → 抛错，不编一棵树出来 */
    const broken = scriptedClient(['不是 JSON', '还不是 JSON'])
    let failed = false
    try {
      await suggestTree({ client: broken, roleName: '社畜' })
    } catch (err) {
      failed = true
      assert(
        err instanceof Error && err.message.length > 0,
        '④ 两次失败要给一个能读的错误'
      )
    }
    assert(failed, '④ 两次都拿不到树必须报错，不能返回空树让用户以为成功了')

    /* 合法但空树 → 也算失败，要重试 */
    const emptyThenOk = scriptedClient(['{"branches":[]}', '{"branches":[{"name":"甲","children":[]}]}'])
    let recovered: Awaited<ReturnType<typeof suggestTree>> | null = null
    try {
      recovered = await suggestTree({ client: emptyThenOk, roleName: '社畜' })
    } catch {
      recovered = null
    }
    equal(
      names(recovered?.tree ?? []),
      ['甲'],
      '④ 空树当失败处理，重试后拿到内容'
    )

    /* parseJsonObject 的 S6 行为没被 S13 的重构改掉 */
    const proposal = parseJsonObject('```json\n{"title":"x"}\n```')
    equal(proposal.title, 'x', '④ S6 的 parseJsonObject 行为不变（S13 抽了公共解析器）')
  }

  /* ══════════════════════════════════════════════════════
   * E. 模板本身要合法（不能模板自己就超限）
   * ══════════════════════════════════════════════════════ */
  {
    equal(TREE_TEMPLATES.length, 3, '⑤ 三套起步模板')
    for (const template of TREE_TEMPLATES) {
      /* 上限要在**模板原文**上量：normalizeTree 之后它一定合规，
       * 拿归一化后的结果去量等于自己验自己（这条一开始就写成了那样）。 */
      assert(
        countTree(template.tree) <= TREE_LIMITS.maxNodes,
        `⑤ 模板「${template.label}」节点数要在上限内（${countTree(template.tree)}）`
      )
      assert(
        treeDepth(template.tree) <= TREE_LIMITS.maxDepth,
        `⑤ 模板「${template.label}」深度要在上限内（${treeDepth(template.tree)}）`
      )
      assert(template.tree.length > 0, `⑤ 模板「${template.label}」不能是空的`)
      /* 再确认归一化过程没有丢掉任何东西（丢了说明模板里有空名字/重名） */
      equal(normalizeTree(template.tree).notes, [], `⑤ 模板「${template.label}」不该产生任何截断说明`)
    }

    /* 模板之间不该撞名（否则用户切模板时看到两套一样的） */
    equal(
      new Set(TREE_TEMPLATES.map((t) => t.label)).size,
      TREE_TEMPLATES.length,
      '⑤ 模板标签不能重名'
    )
  }

  /* ══════════════════════════════════════════════════════
   * F. 接真实仓储：确认后一次事务建完整棵树
   * ══════════════════════════════════════════════════════ */
  {
    const dir = mkdtempSync(join(tmpdir(), 'second-brain-s13-'))
    const app = openAppDatabase(join(dir, 'second-brain.db'))
    const { roles, branches } = app.repos

    const role = roles.create({ name: '社畜' })

    /* ④ 没确认 → 库里一条都不能多 */
    const suggestion = normalizeTree({
      branches: [
        { name: '工作', children: [{ name: '项目', children: [] }, { name: '会议', children: [] }] },
        { name: '学习', children: [] }
      ]
    })
    equal(branches.listByRole(role.id), [], '④ 只出草稿时库里必须还是空的')

    /* ⑤ 确认 → 父子关系、兄弟顺序都对 */
    const created = branches.createTree({ roleId: role.id, roots: suggestion.tree })
    equal(created.length, 4, '⑤ 四个节点（含子分支）都建好了')

    const all = branches.listByRole(role.id)
    const byName = new Map(all.map((branch) => [branch.name, branch]))
    equal(
      all.filter((b) => !b.parentId).map((b) => b.name),
      ['工作', '学习'],
      '⑤ 根分支顺序 = 树里的顺序'
    )
    equal(byName.get('项目')!.parentId, byName.get('工作')!.id, '⑤ 项目的父节点是工作')
    equal(byName.get('会议')!.parentId, byName.get('工作')!.id, '⑤ 会议的父节点是工作')
    equal(byName.get('学习')!.parentId, null, '⑤ 学习是根分支')

    /* sort = 同级序号，不是 MAX+1 的累加值 */
    equal(byName.get('工作')!.sort, 0, '⑤ 第一个根分支 sort=0')
    equal(byName.get('学习')!.sort, 1, '⑤ 第二个根分支 sort=1')
    equal(byName.get('项目')!.sort, 0, '⑤ 子分支的 sort 在父节点内从 0 开始')
    equal(byName.get('会议')!.sort, 1, '⑤ 子分支按顺序编号')

    /* 再建一次不冲突：新树接在已有根分支后面（同级序号从 0 起，但都在新父节点下） */
    const second = roles.create({ name: '第二个角色' })
    branches.createTree({ roleId: second.id, roots: [{ name: 'A', children: [] }] })
    equal(branches.listByRole(second.id).length, 1, '⑤ 另一个角色的树互不干扰')

    /* ⑤ 事务：第 2 个节点空名字 → 整棵树都不能留下 */
    const before = branches.listByRole(role.id).length
    let rolledBack = false
    try {
      branches.createTree({
        roleId: role.id,
        roots: [{ name: '财务', children: [] }, { name: '   ', children: [] }]
      })
    } catch {
      rolledBack = true
    }
    assert(rolledBack, '⑤ 中途失败必须抛错')
    equal(
      branches.listByRole(role.id).length,
      before,
      '⑤ 中途失败要整体回滚——半个树比没有树更糟'
    )
    equal(
      branches.listByRole(role.id).some((b) => b.name === '财务'),
      false,
      '⑤ 已经插入的那个「财务」也必须被回滚掉'
    )

    /* ⑤ 空树入库要报错，而不是静默建 0 个 */
    let emptyThrew = false
    try {
      branches.createTree({ roleId: role.id, roots: [] })
    } catch {
      emptyThrew = true
    }
    assert(emptyThrew, '⑤ 空树不许入库')

    app.close()
    rmSync(dir, { recursive: true, force: true })
  }

  console.log(`\n✅ S13 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S13 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
