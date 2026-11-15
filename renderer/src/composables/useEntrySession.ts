/**
 * 编辑会话：打开 / 新建 / 保存 / 清空（#8 之后它和"标签"绑在一起）。
 *
 * ## 为什么单独一个文件
 *
 * 这里处理编辑器草稿的生命周期和落库。
 * 留在 App.vue 里会让那个文件越来越大（上限 35KB，它已经贴着上限）。
 *
 * ## 为什么依赖注入
 *
 * 它们读写的是 App 的响应式状态（draft / savedEntry / 标签 API / 列表刷新），
 * 而 App 又要 import 这个文件 —— 直接 import 会成环形依赖。
 * 传函数进来，这一层只负责编排顺序。
 */
import type { ComputedRef, Ref } from 'vue'
import type { Attachment, Entry } from '@shared/domain'
import type { RefDetail } from '@shared/ipc'
import type { EditorTab, TabContent } from './useEditorTabs'

type Run = <T>(task: () => Promise<T>) => Promise<T | null>

export interface EntrySessionDeps {
  /** 单例草稿（由 useEditorTabs 持有，始终代表当前标签） */
  readDraft: () => TabContent
  editingEntryId: Ref<string | null>
  canSave: ComputedRef<boolean>
  activeRoleId: Ref<string>
  activeBranchId: Ref<string>

  /* 标签 API */
  openInTab: (entry: Entry) => unknown
  ensureActiveTab: (roleId: string | null) => EditorTab
  openBlank: (roleId: string | null, branchId: string) => unknown
  resetTabs: (roleId: string | null) => void
  markSaved: (tabId: string, entry: Entry, submitted: TabContent) => void

  /* 编辑器周边状态 */
  savedEntry: Ref<Entry | null>
  refs: Ref<RefDetail[]>
  attachments: Ref<Attachment[]>
  pendingFiles: Ref<File[]>

  /* 外部动作 */
  run: Run
  loadEntryDetails: (entryId: string) => Promise<unknown>
  prefetch: (bodyMd: string) => Promise<void>
  loadEntries: () => Promise<unknown>
  loadSide: () => Promise<unknown>
}

export function useEntrySession(deps: EntrySessionDeps) {
  let saving = false

  /** 清掉编辑器周边（附件 / 引用 / 待上传 / 已保存态） */
  function clearSurroundings(): void {
    deps.savedEntry.value = null
    deps.refs.value = []
    deps.attachments.value = []
    deps.pendingFiles.value = []
  }

  /**
   * 新建 = 开一个新标签（不落库，保存时才建）。
   * 不再"清空当前草稿"——那会让用户丢掉手上正在写的东西（#8 的价值就在这）。
   */
  function newEntry(): void {
    deps.openBlank(deps.activeRoleId.value || null, deps.activeBranchId.value)
    clearSurroundings()
  }

  /**
   * 清空编辑器到空白态。
   *
   * #8 之后语义变了：不再是"取消编辑"，而是**清掉所有标签**回到空白。
   * 切角色时由调用方先确认脏标签；关单条标签走 closeTab。
   */
  function cancelEdit(): void {
    clearSurroundings()
    deps.resetTabs(deps.activeRoleId.value || null)
  }

  async function editEntry(entry: Entry): Promise<void> {
    /* 已经在这个标签里开着就只切过去 —— 重读库会把那边的未保存改动冲掉 */
    deps.openInTab(entry)
    deps.savedEntry.value = null
    await deps.run(() => deps.loadEntryDetails(entry.id))
    await deps.prefetch(entry.bodyMd)
  }

  async function saveEntry(): Promise<boolean> {
    if (saving || !deps.canSave.value) return false
    const tab = deps.ensureActiveTab(deps.activeRoleId.value || null)
    const submitted = deps.readDraft()
    const payload = { ...submitted, title: submitted.title.trim(), templateId: submitted.templateId || null }

    saving = true
    try {
      return (await deps.run(async () => {
        const entry = tab.entryId
          ? await window.bridge.updateEntry({ entryId: tab.entryId, ...payload })
          : await window.bridge.createEntry(payload)
        deps.markSaved(tab.id, entry, submitted)
        if (deps.editingEntryId.value === entry.id) {
          deps.savedEntry.value = entry
          deps.pendingFiles.value = []
        }
        await Promise.all([deps.loadEntries(), deps.loadSide()])
        return true
      })) ?? false
    } finally {
      saving = false
    }
  }

  return { newEntry, cancelEdit, editEntry, saveEntry }
}
