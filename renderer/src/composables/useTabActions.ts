/**
 * 标签栏的动作（#8）。
 *
 * ## 为什么单独一个文件
 *
 * 切标签、关标签、"保存后关闭"这三件事都要协调**编辑器之外**的状态：
 * 附件列表、引用列表、待上传文件、正在编辑的条目、以及保存流程本身。
 * 留在 App.vue 里会让那个文件继续膨胀（它已经到 39KB，上限 35KB）。
 *
 * ## 依赖为什么注入
 *
 * 这些状态都是 App 的（`run`、`loadEntryDetails`、`savedEntry` …），
 * 而 App 又要 import 这个文件 —— 直接 import 会成环形依赖。
 * 所以把"读写状态"的函数传进来，这一层只负责编排顺序。
 */
import type { Ref } from 'vue'
import { computed, type ComputedRef } from 'vue'
import type { EditorTab } from './useEditorTabs'

export interface TabActionDeps {
  tabs: Ref<EditorTab[]>
  activeTabId: Ref<string | null>
  /** 判断某条标签是否脏（逻辑在 useEditorTabs） */
  isDirty: (tab: EditorTab) => boolean
  activate: (tabId: string) => void
  close: (tabId: string) => EditorTab | null
  /** 读一条条目的详情（附件 / 引用） */
  loadDetails: (entryId: string) => Promise<unknown>
  /** 预取正文里内嵌的附件（#12） */
  prefetch: (bodyMd: string) => Promise<void>
  saveEntry: () => Promise<void>
  /** 保存失败时会被写成非空 */
  error: Ref<string | null>
  /** 让编辑器回到"没有正在编辑的条目"的干净态 */
  clearEditor: () => void
  /** 非阻塞的一小段等待（切标签后让 Vue 先把 props 同步下去） */
  wait?: (ms: number) => Promise<void>
}

export interface TabActions {
  dirtyTabIds: ComputedRef<string[]>
  selectTab: (tabId: string) => void
  closeTab: (tabId: string) => void
  saveThenCloseTab: (tabId: string) => Promise<void>
  discardCloseTab: (tabId: string) => void
  /** 离开当前分支/角色前确认（有脏标签就弹一次） */
  confirmDiscard: () => boolean
}

const defaultWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export function useTabActions(deps: TabActionDeps): TabActions {
  const wait = deps.wait ?? defaultWait

  const dirtyTabIds = computed(() => deps.tabs.value.filter((tab) => deps.isDirty(tab)).map((tab) => tab.id))

  /** 切过去之后把那一条的附件 / 引用重读一遍，否则侧栏还挂着上一条的 */
  function reloadSideFor(tab: EditorTab | null): void {
    if (!tab?.entryId) return
    const id = tab.entryId
    void deps.loadDetails(id).then(() => deps.prefetch(tab.content.bodyMd))
  }

  function selectTab(tabId: string): void {
    if (tabId === deps.activeTabId.value) return
    deps.activate(tabId)
    reloadSideFor(deps.tabs.value.find((tab) => tab.id === tabId) ?? null)
  }

  function closeTab(tabId: string): void {
    const wasActive = tabId === deps.activeTabId.value
    const next = deps.close(tabId)
    /* 关掉当前这条才需要清侧栏；关别的标签视觉上什么都没变 */
    if (!wasActive) return
    deps.clearEditor()
    reloadSideFor(next)
  }

  /**
   * 脏标签的「保存后关闭」。
   *
   * 要关的可能是**非激活**标签，而保存只作用于激活标签 ——
   * 所以先切过去、存库、再关。中间那次切换是必要的。
   */
  async function saveThenCloseTab(tabId: string): Promise<void> {
    if (tabId !== deps.activeTabId.value) {
      deps.activate(tabId)
      await wait(60)
    }
    await deps.saveEntry()
    /* 存失败（错误被写进 error）就别关，否则用户以为存上了 */
    if (deps.error.value) return
    closeTab(tabId)
  }

  function discardCloseTab(tabId: string): void {
    closeTab(tabId)
  }

  /**
   * 离开当前编辑现场前确认脏标签可以丢。
   *
   * 标签**按分支隔离**（见 useEditorTabs 的注释），所以切分支等于把标签全清掉。
   * 有未保存改动却不响地清空 = 静默丢数据，必须问一次。
   */
  function confirmDiscard(): boolean {
    const count = dirtyTabIds.value.length
    if (!count) return true
    return window.confirm(`还有 ${count} 个标签有未保存的改动，切换后会丢失。继续？`)
  }

  return { dirtyTabIds, selectTab, closeTab, saveThenCloseTab, discardCloseTab, confirmDiscard }
}
