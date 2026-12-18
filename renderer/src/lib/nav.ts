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
  | 'stats'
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

export type NavKey = 'memory' | 'search' | 'graph' | 'vault' | 'export' | 'stats'

export interface NavItem {
  key: NavKey
  icon: NavIconName
  label: string
  /** 悬停说明（这个功能做什么） */
  detail: string
}

/**
 * 左栏从上到下的顺序：记忆 / 搜索 / 关系视图 ─分隔─ 保险库 / 导出 / 统计
 *
 * **「分支树」不再是独立导航项**（#9，与用户讨论后合并）：
 * 它和「记忆」是同一个轴上的两种视图，拆成两个互斥面板的代价是
 * "换个分支看条目"要点三次、切两次面板。现在树常驻在记忆栏顶部。
 */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    key: 'memory',
    icon: 'memory',
    label: '记忆',
    detail: '分支树 + 当前分支的条目卡片，点开在右侧编辑器里看'
  },
  {
    key: 'search',
    icon: 'search',
    label: '搜索',
    // S11 起是真实面板
    detail: '全库搜索标题 / 正文 / 字段值，加字段筛选（如「抽数 > 50 且 got = false」）。语义检索留到 M2。'
  },
  {
    key: 'graph',
    icon: 'graph',
    label: '关系视图',
    // S12 起是真实面板
    detail: '分支树 + 旁支引用连线的可视化。确定性分层布局：同一个库每次画同一张图，点节点直接跳到该分支。粒子连线大脑在 M2。'
  },
  {
    key: 'vault',
    icon: 'vault',
    label: '保险库',
    // S8.3 起这是真实面板，不再是「计划中」
    detail: '分支加密后不可读，输主密码可解；恢复码 12 词，抄写保管。密钥链：主密码 → scrypt → KEK → 包裹随机主密钥（D31）。'
  },
  {
    key: 'export',
    icon: 'export',
    label: '导出',
    // S9 起是真实面板
    detail: '三种格式：Markdown 包（给 AI 用）、JSON（含 schema）、.vault 加密包（凭密码可在别处还原）。明文导出需二次确认。'
  },
  {
    key: 'stats',
    icon: 'stats',
    label: '统计',
    // S23D 起是真实页面（全页，不进左栏）
    detail: '现存条目按录入月分布（北京时间），外加角色占比与分支热度。保险库锁定时只统计可见条目。'
  }
]

/**
 * 侧栏宽度（U14）。
 *
 * 记忆栏提到 **320**：合并后要同时放下树和列表，240px 里树的缩进到第三层
 * 就只剩半个字宽。320 是"能放下两层缩进 + 条目标题"的下限。
 */
export const NAV_WIDTH: Record<NavKey, number> = {
  memory: 320,
  search: 280,
  graph: 280,
  vault: 280,
  export: 280,
  stats: 280
}

/** 浮层树的显示样式（U16：内部可切换，选择持久化） */
export type FloatTreeStyle = 'vertical' | 'wide'

export const FLOAT_TREE_STYLE_KEY = 'second-brain:float-tree-style'
