/**
 * 功能导航（U14）的图标名字表。
 *
 * 单独放一个 .ts 而不是写在 <script setup> 里：script setup 不允许 export，
 * 而 IconRail / FloatingTree / EntryEditor 都要引这个类型。
 */
export type NavIconName =
  | 'memory'
  | 'tree'
  | 'search'
  | 'graph'
  | 'vault'
  | 'export'
  | 'settings'
  | 'chevron'
  | 'plus'
  | 'close'
  | 'more'
  | 'panel'
  | 'pencil'
  | 'trash'
  | 'ai'
  | 'import'
  | 'lock'
  | 'unlocked'
  | 'grip'

export type NavKey = 'memory' | 'tree' | 'search' | 'graph' | 'vault' | 'export'

export interface NavItem {
  key: NavKey
  icon: NavIconName
  label: string
  /** 计划中的切片（S8/S9/S11/S12）——显示但标灰 + 小点（U18） */
  slice: string | null
  /** 计划中面板里的说明 */
  detail: string
}

/** 左栏从上到下的顺序：记忆 / 分支树 / 搜索 / 关系视图 ─分隔─ 保险库 / 导出 */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    key: 'memory',
    icon: 'memory',
    label: '记忆',
    slice: null,
    detail: '按分支列出条目的两行卡片，点开在右侧编辑器里看'
  },
  {
    key: 'tree',
    icon: 'tree',
    label: '分支树',
    slice: null,
    detail: '竖排折叠树，拖拽移动、改名、删除、挂旁支引用'
  },
  {
    key: 'search',
    icon: 'search',
    label: '搜索',
    // S11 起是真实面板
    slice: null,
    detail: '全库搜索标题 / 正文 / 字段值，加字段筛选（如「抽数 > 50 且 got = false」）。语义检索留到 M2。'
  },
  {
    key: 'graph',
    icon: 'graph',
    label: '关系视图',
    // S12 起是真实面板
    slice: null,
    detail: '分支树 + 旁支引用连线的可视化。确定性分层布局：同一个库每次画同一张图，点节点直接跳到该分支。粒子连线大脑在 M2。'
  },
  {
    key: 'vault',
    icon: 'vault',
    label: '保险库',
    // S8.3 起这是真实面板，不再是「计划中」
    slice: null,
    detail: '分支加密后不可读，输主密码可解；恢复码 12 词，抄写保管。密钥链：主密码 → scrypt → KEK → 包裹随机主密钥（D31）。'
  },
  {
    key: 'export',
    icon: 'export',
    label: '导出',
    // S9 起是真实面板
    slice: null,
    detail: '三种格式：Markdown 包（给 AI 用）、JSON（含 schema）、.vault 加密包（凭密码可在别处还原）。明文导出需二次确认。'
  }
]

/** 侧栏宽度：记忆 = 280px，分支树 = 240px（U14） */
export const NAV_WIDTH: Record<NavKey, number> = {
  memory: 280,
  tree: 240,
  search: 280,
  graph: 280,
  vault: 280,
  export: 280
}

/** 浮层树的显示样式（U16：内部可切换，选择持久化） */
export type FloatTreeStyle = 'vertical' | 'wide'

export const FLOAT_TREE_STYLE_KEY = 'second-brain:float-tree-style'

/** 侧栏里"计划中"的导航键（其余两个是已实现的记忆 / 分支树） */
export function isPlanned(key: NavKey): boolean {
  const item = NAV_ITEMS.find((entry) => entry.key === key)
  return item ? item.slice !== null : false
}
