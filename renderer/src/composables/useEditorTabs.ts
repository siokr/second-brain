/**
 * 编辑区多标签（#8）。
 *
 * ## 为什么用"交换缓冲"而不是把每个标签做成独立响应式对象
 *
 * 编辑器（EntryEditor）、保存（saveEntry）、粘贴（usePasteImages）、
 * 附件与引用面板，全部直接读写 `draft` / `draftTemplateId` / `draftFields`。
 * 如果把它们改成"跟着当前标签走"的计算属性，等于同时动 5 个文件的读写路径 ——
 * 每个地方都可能漏。
 *
 * 所以这里保留**单例**，只在切换时做一次交换：
 *   切走前：把单例内容**存回**旧标签
 *   切进来：把新标签内容**载入**单例
 * 代价是切标签时有一次同步写，好处是上面那 5 个地方一行都不用改。
 *
 * ## 标签为什么按分支隔离
 *
 * 新建条目用的是"当前分支"（`createEntry({ primaryBranchId: activeBranchId })`）。
 * 如果标签能跨分支，从 A 分支的标签里保存新条目就会建到 B 分支去 ——
 * 而且这种错**不会报错**，用户过几天才发现东西不见了。
 * 所以切分支时标签整体清空（有改动先拦），保证所有标签和当前分支一致。
 */
import { computed, reactive, ref } from 'vue'
import type { Entry, FieldValue } from '@shared/domain'
import type { SecurityLevel } from '@shared/domain'

/** 一个标签里"可编辑的那部分"，和 draft 单例的字段一一对应 */
export interface TabContent {
  title: string
  bodyMd: string
  security: SecurityLevel
  roleIds: string[]
  templateId: string
  fields: Record<string, FieldValue>
}

export interface EditorTab {
  id: string
  /** 已保存条目的 id；null = 新建但还没存 */
  entryId: string | null
  content: TabContent
  /**
   * 上次"已保存 / 刚打开"时的内容快照（JSON）。
   * 和当前内容不同就是脏 —— 这样不用在每个输入处手动置脏标记，
   * 也就不存在"漏标一处导致关标签时不提示"。
   */
  baseline: string
}

let seq = 0
function nextTabId(): string {
  seq += 1
  return `tab-${seq}`
}

function snapshot(content: TabContent): string {
  return JSON.stringify(content)
}

function emptyContent(roleId: string | null): TabContent {
  return {
    title: '',
    bodyMd: '',
    security: 'public',
    roleIds: roleId ? [roleId] : [],
    templateId: '',
    fields: {}
  }
}

export function useEditorTabs() {
  /*
   * 单例：编辑器直接绑这三个。
   * 它们**始终代表当前激活标签**的内容 —— 切标签时由 activate() 负责同步。
   */
  const draft = reactive({
    title: '',
    bodyMd: '',
    security: 'public' as SecurityLevel,
    roleIds: [] as string[]
  })
  const draftTemplateId = ref('')
  const draftFields = ref<Record<string, FieldValue>>({})

  /** 正在编辑的**已保存条目** id；新建态为 null */
  const editingEntryId = ref<string | null>(null)

  const tabs = ref<EditorTab[]>([])
  const activeTabId = ref<string | null>(null)

  const activeTab = computed(() => tabs.value.find((tab) => tab.id === activeTabId.value) ?? null)

  /** 把单例读出来，组成一份内容 */
  function readDraft(): TabContent {
    return {
      title: draft.title,
      bodyMd: draft.bodyMd,
      security: draft.security,
      roleIds: [...draft.roleIds],
      templateId: draftTemplateId.value,
      fields: { ...draftFields.value }
    }
  }

  /** 把一份内容写进单例 */
  function writeDraft(content: TabContent): void {
    draft.title = content.title
    draft.bodyMd = content.bodyMd
    draft.security = content.security
    draft.roleIds = [...content.roleIds]
    draftTemplateId.value = content.templateId
    draftFields.value = { ...content.fields }
  }

  /**
   * 把单例的当前内容**存回**激活标签。
   * 所有"要切走 / 要关掉 / 要保存"的路径都必须先调它，
   * 否则最后一次输入会留在单例里、跟着被覆盖掉。
   */
  function flush(): void {
    const tab = activeTab.value
    if (!tab) return
    tab.content = readDraft()
    /*
     * 标题跟着改：标签上的字必须和编辑器里的标题一致，
     * 否则用户看到"标签写着 A、内容是 B"。
     */
    tab.entryId = editingEntryId.value
  }

  /** 这条标签有未保存改动吗 */
  function isDirty(tab: EditorTab): boolean {
    /* 激活的那条要拿单例比 —— 标签里存的是上次 flush 的内容 */
    if (tab.id === activeTabId.value) {
      return snapshot(readDraft()) !== tab.baseline || editingEntryId.value !== tab.entryId
    }
    return snapshot(tab.content) !== tab.baseline
  }

  const anyDirty = computed(() => tabs.value.some((tab) => isDirty(tab)))

  function activate(tabId: string): void {
    if (tabId === activeTabId.value) return
    flush()
    const target = tabs.value.find((tab) => tab.id === tabId)
    if (!target) return
    activeTabId.value = target.id
    editingEntryId.value = target.entryId
    writeDraft(target.content)
  }

  /**
   * 打开一条已保存的条目。
   * 已经开着就只切过去（保留那边的未保存改动），不重读库 —— 否则会把改动冲掉。
   */
  function open(entry: Entry): EditorTab {
    const existing = tabs.value.find((tab) => tab.entryId === entry.id)
    if (existing) {
      activate(existing.id)
      return existing
    }
    flush()
    const content: TabContent = {
      title: entry.title,
      bodyMd: entry.bodyMd,
      security: entry.security,
      roleIds: [...entry.roleIds],
      templateId: entry.templateId ?? '',
      fields: { ...entry.fields }
    }
    const tab: EditorTab = {
      id: nextTabId(),
      entryId: entry.id,
      content,
      baseline: snapshot(content)
    }
    tabs.value = [...tabs.value, tab]
    activeTabId.value = tab.id
    editingEntryId.value = entry.id
    writeDraft(content)
    return tab
  }

  /** 新建一条空白（不落库，保存时才建） */
  function openBlank(roleId: string | null): EditorTab {
    flush()
    const content = emptyContent(roleId)
    const tab: EditorTab = {
      id: nextTabId(),
      entryId: null,
      content,
      baseline: snapshot(content)
    }
    tabs.value = [...tabs.value, tab]
    activeTabId.value = tab.id
    editingEntryId.value = null
    writeDraft(content)
    return tab
  }

  /**
   * 关一条标签，返回关掉之后应该激活哪条（可能为 null）。
   * 脏检查由调用方负责 —— 这里只管"真的关"。
   */
  function close(tabId: string): EditorTab | null {
    const index = tabs.value.findIndex((tab) => tab.id === tabId)
    if (index < 0) return null
    const wasActive = activeTabId.value === tabId

    tabs.value = tabs.value.filter((tab) => tab.id !== tabId)

    if (!wasActive) return activeTab.value ?? null

    /* 关掉的是当前这条：优先右边，没有就左边 */
    const next = tabs.value[index] ?? tabs.value[index - 1] ?? null
    activeTabId.value = next?.id ?? null
    editingEntryId.value = next?.entryId ?? null
    if (next) {
      writeDraft(next.content)
    } else {
      writeDraft(emptyContent(null))
    }
    return next
  }

  /** 保存成功后调：以当前内容为新基线，标签就不脏了 */
  function markSaved(entryId: string | null): void {
    const tab = activeTab.value
    if (!tab) return
    tab.entryId = entryId
    editingEntryId.value = entryId
    tab.content = readDraft()
    tab.baseline = snapshot(tab.content)
  }

  /** 切分支 / 切角色时清空（调用方已确认没有脏标签，或用户选择了丢弃） */
  function reset(roleId: string | null): void {
    tabs.value = []
    activeTabId.value = null
    editingEntryId.value = null
    writeDraft(emptyContent(roleId))
  }

  return {
    draft,
    draftTemplateId,
    draftFields,
    editingEntryId,
    tabs,
    activeTabId,
    activeTab,
    anyDirty,
    isDirty,
    flush,
    activate,
    open,
    openBlank,
    close,
    markSaved,
    reset,
    readDraft,
    writeDraft
  }
}
