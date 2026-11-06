/**
 * AI 建议分支树（S13 / D23）。
 *
 * ## 这一层只产草稿，不落库
 *
 * 和 S6 的 `extractProposal` 同一个纪律：模型给什么都要经过 `normalizeTree`
 * 收敛成合法形状，再交给用户改，最后由 `branches.createTree` 一次事务写进去。
 *
 * ## 为什么要硬上限
 *
 * 模型很容易「一棵树给你 40 个分支、深度 5 层」。原样写库的话：
 * 侧栏树立刻变成一屏滚不完的列表，用户第一件事是删，而不是用。
 * 所以上限写在代码里（不是写在 prompt 里让它自觉），超了就截断，
 * 并且**把截断这件事告诉用户**（`notes`）—— 静默丢节点比报错更糟。
 *
 * ## 模板只是种子
 *
 * D23 定的是「不采用固定模板」。这里的模板只在**没有 API key / 调不通**时出现，
 * 而且是丢进同一个可编辑的树里，用户改完才入库——它顶替的是空白，
 * 不是顶替 AI。
 */
import type { ProposedBranchNode, TreeTemplateView } from '../../shared/ai'
import type { ChatClient, ChatMessage } from './client'
import { parseJsonValue } from './json'

export const TREE_LIMITS = {
  /** 最多到第几层（角色下面的第一层算第 1 层） */
  maxDepth: 3,
  /** 整棵树最多多少个节点 */
  maxNodes: 12,
  /** 单个名字最多多少字（侧栏一行放得下） */
  maxNameChars: 20
} as const

export interface TreeSuggestion {
  tree: ProposedBranchNode[]
  /** 被截断 / 丢掉的东西，界面上必须显示（不静默） */
  notes: string[]
}

const SYSTEM_PROMPT = [
  '你是一个个人记忆管理系统的分类助手。用户会给你一个「角色名」和一句可选的描述，',
  '你要为他设计一棵初始的分支树（用来分类他的记忆条目）。',
  '只输出一个 JSON 对象，不要输出任何解释、不要用 markdown 代码块包裹：',
  '{',
  '  "branches": [',
  '    { "name": "分支名", "children": [ { "name": "子分支名", "children": [] } ] }',
  '  ]',
  '}',
  '规则：',
  `1. 每个分支名不超过 ${TREE_LIMITS.maxNameChars} 个字，用用户平时会说的人话，不要用"其他/杂项/未分类"。`,
  `2. 一层一层展开，最多 ${TREE_LIMITS.maxDepth} 层，整棵树最多 ${TREE_LIMITS.maxNodes} 个节点。`,
  '3. 子分支要真的属于父分支（父是"工作"，子可以是"项目/会议"，不能是"体检"）。',
  '4. 不要重复名字；宁可少给几个，也不要凑数。',
  '5. 只输出 JSON。'
].join('\n')

export function buildTreeMessages(roleName: string, hint: string): ChatMessage[] {
  const description = hint.trim()
  const lines = [`角色名：${roleName}`]
  if (description) lines.push(`补充描述：${description.slice(0, 300)}`)
  lines.push('', '请为这个角色设计初始分支树。')
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: lines.join('\n') }
  ]
}

/* ── 收敛 ─────────────────────────────────────────────── */

function asName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  /* 名字里的换行/制表符会撑坏侧栏一行的高度，统一压成单个空格 */
  const cleaned = value.replace(/\s+/g, ' ').trim()
  return cleaned ? cleaned : null
}

/** 模型可能把子节点放在 children / subs / branches 里，全认 */
function childrenOf(raw: Record<string, unknown>): unknown[] {
  for (const key of ['children', 'subs', 'branches']) {
    const value = raw[key]
    if (Array.isArray(value)) return value
  }
  return []
}

function nodesOf(raw: unknown): unknown[] {
  /* 顶层可能是 { branches: [...] } / { tree: [...] } / 直接数组 */
  if (Array.isArray(raw)) return raw
  if (raw && typeof raw === 'object') {
    const object = raw as Record<string, unknown>
    for (const key of ['branches', 'tree', 'children', 'nodes']) {
      const value = object[key]
      if (Array.isArray(value)) return value
    }
  }
  return []
}

/**
 * 把模型（或用户从界面上传回来）的树收敛成合法形状。
 *
 * 不抛错、不猜内容：不合法的节点直接丢掉并记 `notes`。
 * 抛错会让「AI 给了 5 层」变成「整棵树白拿了」，用户还得从头说一遍。
 */
export function normalizeTree(raw: unknown): TreeSuggestion {
  const notes: string[] = []
  let total = 0
  let droppedDeep = 0
  let droppedOver = 0
  let droppedEmpty = 0
  let droppedDuplicate = 0
  let clipped = 0

  const walk = (items: unknown[], depth: number): ProposedBranchNode[] => {
    const out: ProposedBranchNode[] = []
    const seen = new Set<string>()

    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const object = item as Record<string, unknown>

      let name = asName(object['name']) ?? asName(object['title']) ?? asName(object['label'])
      if (!name) {
        droppedEmpty += 1
        continue
      }
      if (name.length > TREE_LIMITS.maxNameChars) {
        name = name.slice(0, TREE_LIMITS.maxNameChars)
        clipped += 1
      }
      if (seen.has(name)) {
        droppedDuplicate += 1
        continue
      }
      if (total >= TREE_LIMITS.maxNodes) {
        droppedOver += 1
        continue
      }

      seen.add(name)
      total += 1

      const kids = childrenOf(object)
      let children: ProposedBranchNode[] = []
      if (kids.length > 0) {
        if (depth >= TREE_LIMITS.maxDepth) {
          /* 到顶了：子节点整支丢掉，但记下数量 */
          droppedDeep += countNodes(kids)
        } else {
          children = walk(kids, depth + 1)
        }
      }
      out.push({ name, children })
    }
    return out
  }

  const tree = walk(nodesOf(raw), 1)

  if (droppedEmpty > 0) notes.push(`丢掉了 ${droppedEmpty} 个没有名字的分支`)
  if (droppedDuplicate > 0) notes.push(`同一层有重名，去掉了 ${droppedDuplicate} 个`)
  if (droppedDeep > 0) notes.push(`超过 ${TREE_LIMITS.maxDepth} 层的 ${droppedDeep} 个节点没有采用`)
  if (droppedOver > 0) notes.push(`超过 ${TREE_LIMITS.maxNodes} 个上限，去掉了 ${droppedOver} 个`)
  if (clipped > 0) notes.push(`${clipped} 个名字超过 ${TREE_LIMITS.maxNameChars} 字，已截断`)

  return { tree, notes }
}

function countNodes(items: unknown[]): number {
  let n = 0
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    n += 1
    n += countNodes(childrenOf(item as Record<string, unknown>))
  }
  return n
}

/** 节点总数（含子节点） */
export function countTree(tree: ProposedBranchNode[]): number {
  return tree.reduce((sum, node) => sum + 1 + countTree(node.children), 0)
}

/** 最大深度；空树 = 0 */
export function treeDepth(tree: ProposedBranchNode[]): number {
  return tree.reduce((max, node) => Math.max(max, 1 + treeDepth(node.children)), 0)
}

/**
 * 入库前的最后一道校验：**用户从界面传回来的树也要过这里**。
 *
 * 渲染进程可以发任何东西过来，不能因为"是我们自己画的界面"就跳过校验。
 */
export function assertTreeShape(raw: unknown): ProposedBranchNode[] {
  const { tree } = normalizeTree(raw)
  if (tree.length === 0) throw new Error('这棵树是空的，至少留一个分支')
  if (countTree(tree) > TREE_LIMITS.maxNodes) {
    throw new Error(`分支太多了（上限 ${TREE_LIMITS.maxNodes} 个）`)
  }
  if (treeDepth(tree) > TREE_LIMITS.maxDepth) {
    throw new Error(`层级太深了（上限 ${TREE_LIMITS.maxDepth} 层）`)
  }
  return tree
}

/* ── 调模型 ───────────────────────────────────────────── */

export interface SuggestTreeOptions {
  client: ChatClient
  roleName: string
  /** 用户补的一句话，可以为空 */
  hint?: string
}

/** 调模型 + 解析；解析失败重试一次，仍失败就报错，不猜 */
export async function suggestTree(options: SuggestTreeOptions): Promise<TreeSuggestion> {
  const { client, roleName, hint = '' } = options
  const base = buildTreeMessages(roleName, hint)

  const first = await client.complete(base)
  try {
    const normalized = normalizeTree(parseJsonValue(first))
    if (normalized.tree.length > 0) return normalized
  } catch {
    /* 走下面的重试 */
  }

  const retry = await client.complete([
    ...base,
    { role: 'assistant', content: first.slice(0, 2000) },
    {
      role: 'user',
      content:
        '上面的输出不是合法 JSON，或者一个有效分支都没有。只输出一个合法的 JSON 对象，' +
        '形如 {"branches":[{"name":"...","children":[]}]}，不要任何解释或代码块。'
    }
  ])

  const normalized = normalizeTree(parseJsonValue(retry))
  if (normalized.tree.length === 0) throw new Error('AI 没有给出任何可用的分支')
  return normalized
}

/* ── 没有 key 时的起步模板 ─────────────────────────────
 * 只在 AI 用不了的时候出现，而且是丢进同一个可编辑的树里。
 */

export const TREE_TEMPLATES: readonly TreeTemplateView[] = [
  {
    id: 'work',
    label: '工作',
    tree: [
      {
        name: '工作',
        children: [
          { name: '项目', children: [] },
          { name: '会议', children: [] },
          { name: '周报', children: [] }
        ]
      },
      { name: '学习', children: [{ name: '读书', children: [] }, { name: '课程', children: [] }] }
    ]
  },
  {
    id: 'life',
    label: '生活',
    tree: [
      { name: '日常', children: [{ name: '吃了什么', children: [] }, { name: '去了哪', children: [] }] },
      { name: '健康', children: [{ name: '体检', children: [] }, { name: '运动', children: [] }] },
      { name: '家人', children: [] }
    ]
  },
  {
    id: 'study',
    label: '学习',
    tree: [
      { name: '输入', children: [{ name: '书', children: [] }, { name: '文章', children: [] }] },
      { name: '输出', children: [{ name: '笔记', children: [] }, { name: '复盘', children: [] }] }
    ]
  }
]
