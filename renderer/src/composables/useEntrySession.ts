/**
 * 编辑会话：打开 / 新建 / 保存 / 清空（#8 之后它和"标签"绑在一起）。
 *
 * ## 为什么单独一个文件
 *
 * 这五个函数是一件事：**把编辑器里的内容变成库里的条目，或者把它丢掉**。
 * 留在 App.vue 里会让那个文件越来越大（上限 35KB，它已经贴着上限）。
 *
 * ## 为什么依赖注入
 *
 * 它们读写的是 App 的响应式状态（draft / savedEntry / 标签 API / 列表刷新），
 * 而 App 又要 import 这个文件 —— 直接 import 会成环形依赖。
 * 传函数进来，这一层只负责编排顺序。
 */
import type { ComputedRef, Ref } from 'vue'
import type { Attachment, Entry, FieldValue } from '@shared/domain'
import type { RefDetail } from '@shared/ipc'
import type { EditorTab, TabContent } from './useEditorTabs'

type Run = <T>(task: () => Promise<T>) => Promise<T | null>

export interface EntrySessionDeps {
  /** 单例草稿（由 useEditorTabs 持有，始终代表当前标签） */
  draft: TabContent
  draftTemplateId: Ref<string>
  draftFields: Ref<Record<string, FieldValue>>
  editingEntryId: Ref<string | null>
  canSave: ComputedRef<boolean>
  activeRoleId: Ref<string>
  activeBranchId: Ref<string>
  entries: Ref<Entry[]>

  /* 标签 API */
  tabs: Ref<EditorTab[]>
  openInTab: (entry: Entry) => unknown
  openBlank: (roleId: string | null) => unknown
  resetTabs: (roleId: string | null) => void
  markSaved: (entryId: string | null) => void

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
  rememberLastEntry: (branchId: string, entryId: string) => void
  recallLastEntry: (branchId: string) => string | null
  forgetLastEntry: (branchId: string) => void
}

export function useEntrySession(deps: EntrySessionDeps) {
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
    deps.openBlank(deps.activeRoleId.value || null)
    clearSurroundings()
  }

  /**
   * 清空编辑器到空白态。
   *
   * #8 之后语义变了：不再是"取消编辑"，而是**清掉所有标签**回到空白。
   * 切角色 / 切分支时用它；关单条标签走 closeTab（那条会保留别的标签）。
   * 调用方负责确认没有脏标签。
   */
  function cancelEdit(): void {
    clearSurroundings()
    /*
     * 草稿也要一起清（反馈 #4）：原来只清「正在编辑哪一条」，切分支后编辑器
     * 还留着上一条的标题正文，用户以为它跟着搬过来了。**这个 bug 不报错。**
     */
    deps.resetTabs(deps.activeRoleId.value || null)
  }

  async function editEntry(entry: Entry): Promise<void> {
    /* 已经在这个标签里开着就只切过去 —— 重读库会把那边的未保存改动冲掉 */
    const already = deps.tabs.value.find((tab) => tab.entryId === entry.id)
    deps.openInTab(entry)
    deps.savedEntry.value = null
    /* 记住「这个分支上次看的是哪一条」（反馈 #4） */
    deps.rememberLastEntry(entry.primaryBranchId, entry.id)
    if (already) return
    await deps.run(() => deps.loadEntryDetails(entry.id))
    await deps.prefetch(entry.bodyMd)
  }

  /** 切回分支时打开上次看的那条（反馈 #4） */
  async function restoreLastEntry(branchId: string): Promise<void> {
    const entryId = deps.recallLastEntry(branchId)
    if (!entryId) return
    const entry = deps.entries.value.find((item) => item.id === entryId)
    if (!entry) {
      /* 记着的 id 找不到（被删 / 移走 / 没加载出来）就顺手清掉，否则每次切回都白跑 */
      deps.forgetLastEntry(branchId)
      return
    }
    await editEntry(entry)
  }

  async function saveEntry(): Promise<void> {
    if (!deps.canSave.value) return
    await deps.run(async () => {
      const base = {
        title: deps.draft.title.trim(),
        bodyMd: deps.draft.bodyMd,
        security: deps.draft.security,
        roleIds: [...deps.draft.roleIds],
        templateId: deps.draftTemplateId.value || null,
        fields: { ...deps.draftFields.value }
      }

      const editingId = deps.editingEntryId.value
      if (editingId) {
        const entry = await window.bridge.updateEntry({ entryId: editingId, ...base })
        deps.savedEntry.value = entry
        /* 保存成功 → 这条标签不再脏（基线跟着更新） */
        deps.markSaved(entry.id)
        await Promise.all([deps.loadEntries(), deps.loadSide()])
        return
      }

      const entry = await window.bridge.createEntry({ primaryBranchId: deps.activeBranchId.value, ...base })
      deps.savedEntry.value = entry
      /*
       * 新建成功后这条标签从"未命名新标签"变成"已保存条目"：记下 entryId 并重置基线。
       * **不清空草稿** —— #8 之前这里是清空的（准备写了下一条），
       * 但多标签之后清空会让刚存的这条标签变空白，看起来像"存完东西没了"。
       * 想写下一条就点「新建」，那会开新标签。
       */
      deps.markSaved(entry.id)
      await Promise.all([deps.loadEntries(), deps.loadSide()])
      deps.pendingFiles.value = []
    })
  }

  return { newEntry, cancelEdit, editEntry, restoreLastEntry, saveEntry }
}
