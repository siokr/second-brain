<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { APP_NAME, type AppInfo } from '@shared/app-info'
import type { AiStatus, SaveAiConfigPayload } from '@shared/ai'
import type { Attachment, Branch, Entry, Role, Template } from '@shared/domain'
import { isSensitiveLevel } from '@shared/domain'
import type { MirrorStatus, RefDetail, RoleStats, TemplateFieldPayload } from '@shared/ipc'
import { roleColor } from './lib/colors'
import { buildTreeNodes } from './lib/tree'
import type { NavKey } from './lib/nav'
import { lookupAttachment } from './lib/clipboard-images'
import { usePasteImages } from './composables/usePasteImages'
import { useEditorTabs } from './composables/useEditorTabs'
import { useDraftProperties } from './composables/useDraftProperties'
import { useTabActions } from './composables/useTabActions'
import { useEditorSave } from './composables/useEditorSave'
import { useEntrySession } from './composables/useEntrySession'
import { useEditorInspectorState } from './composables/useEditorInspectorState'
import ResizableSidebar from './components/ResizableSidebar.vue'
import ResizableEditorShell from './components/ResizableEditorShell.vue'
import EditorTabs from './components/EditorTabs.vue'
import { useVaultStatus } from './composables/useVaultStatus'
import { useEntryLists } from './composables/useEntryLists'
import AiExtractModal from './components/AiExtractModal.vue'
import EntryEditor from './components/EntryEditor.vue'
import EditorSurfaces from './components/EditorSurfaces.vue'
import EntryList from './components/EntryList.vue'
import MemorySidebar from './components/MemorySidebar.vue'
import OtherPanels from './components/OtherPanels.vue'
import FloatingTree from './components/FloatingTree.vue'
import IconRail from './components/IconRail.vue'
import ImportModal from './components/ImportModal.vue'
import NavIcon from './components/NavIcon.vue'
import GraphPanel from './components/GraphPanel.vue'
import TreeSuggester from './components/TreeSuggester.vue'
import RolePalette from './components/RolePalette.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import StatsPanel from './components/StatsPanel.vue'
import TemplateModal from './components/TemplateModal.vue'

const info = ref<AppInfo | null>(null)
const roles = ref<Role[]>([])
const branches = ref<Branch[]>([])
const branchWeights = ref<Record<string, number>>({})
const templates = ref<Template[]>([])
const refs = ref<RefDetail[]>([])
const attachments = ref<Attachment[]>([])

const activeRoleId = ref('')
const activeBranchId = ref('')
const { entries, sideEntries, entriesHaveLocked, sideHaveLocked, clearLists, loadEntries, loadSide } = useEntryLists(activeBranchId)
const collapsedIds = ref<string[]>([])
const sortKey = ref<'title' | 'updated' | 'fields'>('updated')
const sortDir = ref<'asc' | 'desc'>('desc')

/** 编辑草稿由 useEditorTabs 持有，切换标签时交换内容。 */
const {
  draft,
  draftTemplateId,
  draftFields,
  readDraft,
  editingEntryId,
  tabs: editorTabs,
  activeTabId,
  savedPrimaryBranchId: currentPrimaryBranchId,
  isDirty: isTabDirty,
  activate: activateTab,
  open: openInTab,
  openBlank,
  ensureDraftTab,
  close: closeTab,
  markSaved,
  replaceSaved,
  reset: resetTabs
} = useEditorTabs(activeRoleId, activeBranchId)

const running = ref(false)
const error = ref<string | null>(null)

const settingsOpen = ref(false)
const templateModalOpen = ref(false)
const templateEditing = ref<Template | null>(null)

const aiStatus = ref<AiStatus | null>(null)
const aiOpen = ref(false)
const importOpen = ref(false)
/** S13：建议树面板（角色下 0 个分支时从空状态打开） */
const treeSuggesterOpen = ref(false)
const mirrorStatus = ref<MirrorStatus | null>(null)
const mirrorBusy = ref(false)
const aiBusy = ref(false)
const aiBranchSensitive = computed(
  () => activeBranch.value !== null && isSensitiveLevel(activeBranch.value.security)
)

const creatingBranch = ref(false)
const newBranchName = ref('')
const creatingBranchParentId = ref<string | null>(null)

/** 左栏当前选中的功能；侧栏内容由它决定，同时只显示一个面板 */
const activeNav = ref<NavKey>('memory')
/** 角色命令面板（U15）：Ctrl+K / 点头像 */
const paletteOpen = ref(false)
/** 浮层树（U16）：列表模式下点「选择分支」唤出 */
const floatTreeOpen = ref(false)
/** 检查器（U19）：打开时编辑器让出检查器宽度 */
const {
  inspectorOpen, inspectorTab, propertiesPopoverOpen, inspectorVisible,
  toggleInspector: toggleInspectorState, openProperties, pinProperties, unpinProperties, closePopover
} = useEditorInspectorState(activeTabId, editingEntryId)

/** 保险库状态与徽标（useVaultStatus.ts） */
const { vaultStatus, refreshVault, vaultLabel, vaultLocked, vaultLockTitle } = useVaultStatus()

/** 每个角色的 分支数 / 条目数，命令面板用；一次往返拿全（U20） */
const roleStats = ref<RoleStats[]>([])
let privacyEpoch = 0
const paletteError = ref<string | null>(null)

const paletteTrigger = ref<HTMLElement | null>(null)

const isVaultNav = computed(() => activeNav.value === 'vault')
const isExportNav = computed(() => activeNav.value === 'export')
const isSearchNav = computed(() => activeNav.value === 'search')
const isMemoryNav = computed(() => activeNav.value === 'memory')
const isGraphNav = computed(() => activeNav.value === 'graph')
const isStatsNav = computed(() => activeNav.value === 'stats')

const activeRole = computed(() => roles.value.find((role) => role.id === activeRoleId.value) ?? null)
const activeBranch = computed(() => branches.value.find((branch) => branch.id === activeBranchId.value) ?? null)
const editorBranchId = computed(() => draft.primaryBranchId || (activeTabId.value ? '' : activeBranchId.value))
const editorBranch = computed(() => branches.value.find((branch) => branch.id === editorBranchId.value) ?? null)
const activeTemplate = computed(
  () => templates.value.find((template) => template.id === draftTemplateId.value) ?? null
)
const accent = computed(() => (activeRole.value ? roleColor(activeRole.value) : 'var(--accent)'))

/** 树节点：深度 / 有子节点 / 折叠 / 是否同级最后 */
const treeNodes = computed(() => buildTreeNodes(branches.value, collapsedIds.value))

const branchPath = computed<Branch[]>(() => {
  const path: Branch[] = []
  let current = activeBranch.value
  while (current) {
    path.unshift(current)
    current = current.parentId ? (branches.value.find((branch) => branch.id === current?.parentId) ?? null) : null
  }
  return path
})

const sortedEntries = computed(() => {
  const list = [...entries.value]
  const dir = sortDir.value === 'asc' ? 1 : -1
  list.sort((a, b) => {
    if (sortKey.value === 'title') return a.title.localeCompare(b.title, 'zh-CN') * dir
    if (sortKey.value === 'fields') {
      const count = (entry: Entry): number => Object.values(entry.fields ?? {}).filter((v) => v !== null && v !== '').length
      return (count(a) - count(b)) * dir
    }
    return (a.updatedAt - b.updatedAt) * dir
  })
  return list
})

const currentEntryId = editingEntryId
const canSave = computed(() => draft.title.trim().length > 0 && draft.primaryBranchId !== '')

async function run<T>(task: () => Promise<T>): Promise<T | null> {
  running.value = true
  error.value = null
  try {
    return await task()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
    return null
  } finally {
    running.value = false
  }
}

async function loadRoles(): Promise<void> {
  roles.value = await window.bridge.listRoles()
  if (!activeRoleId.value && roles.value[0]) await selectRole(roles.value[0].id)
}

/** 角色统计（U20）：一次往返拿全，不逐角色循环 */
async function loadRoleStats(): Promise<void> {
  const epoch = privacyEpoch
  try {
    const next = await window.bridge.roleStats()
    if (epoch === privacyEpoch) roleStats.value = next
  } catch {
    // 统计失败不该拦住切角色，面板里显示 "—" 就够
    if (epoch === privacyEpoch) roleStats.value = []
  }
}

async function loadBranches(): Promise<void> {
  const epoch = privacyEpoch
  if (!activeRoleId.value) {
    branches.value = []
    branchWeights.value = {}
    return
  }
  branches.value = await window.bridge.listBranches(activeRoleId.value)
  const nextWeights = await window.bridge.branchWeights(activeRoleId.value)
  if (epoch === privacyEpoch) branchWeights.value = nextWeights
  if (!branches.value.some((branch) => branch.id === activeBranchId.value)) {
    activeBranchId.value = branches.value[0]?.id ?? ''
  }
  await Promise.all([loadEntries(), loadSide()])
}

async function onVaultChanged(): Promise<void> {
  privacyEpoch += 1
  clearLists()
  roleStats.value = []
  branchWeights.value = {}
  const wasLocked = vaultLocked.value
  await refreshVault()
  /* 仅未锁→已锁时清编辑器；已锁定下的 changed（如导出）不能误清公开草稿 */
  if (!wasLocked && vaultLocked.value) resetEditorForRole()
  await Promise.all([loadRoleStats(), loadBranches()])
}

async function loadTemplates(): Promise<void> {
  templates.value = await window.bridge.listTemplates()
}

async function loadEntryDetails(entryId: string): Promise<void> {
  const [refList, files] = await Promise.all([
    window.bridge.listRefs(entryId),
    window.bridge.listAttachments(entryId)
  ])
  if (currentEntryId.value !== entryId) return
  refs.value = refList
  attachments.value = files
}

async function selectRole(roleId: string): Promise<void> {
  if (!confirmDiscardTabs()) return
  activeRoleId.value = roleId
  window.bridge.qaRole?.(roleId)
  activeBranchId.value = ''
  cancelCloseTab()
  resetEditorForRole()
  await run(loadBranches)
}

async function selectBranch(branchId: string): Promise<void> {
  activeBranchId.value = branchId
  await run(async () => {
    await Promise.all([loadEntries(), loadSide()])
    await window.bridge.touchVisit('branch', branchId)
  })
}

/** 搜索命中后切分支、切记忆导航并打开编辑器。 */
async function openFromSearch(entryId: string, branchId: string): Promise<void> {
  await selectBranch(branchId)
  const found = entries.value.find((item) => item.id === entryId)
  if (found) {
    activeNav.value = 'memory'
    await editEntry(found)
  } else {
    /* 条目在当前分支的列表里没找到（可能超过 200 条上限）：
     * 提示用户，而不是静默什么也不做。 */
    console.warn('[search] 该条目不在当前分支列表里', entryId)
  }
}

/** 从关系视图点分支 */
async function openFromGraph(branchId: string): Promise<void> {
  await selectBranch(branchId)
  activeNav.value = 'memory'
}

/** 切换左栏功能 = 换侧栏内容（同时只显示一个，U14） */
function selectNav(key: NavKey): void {
  activeNav.value = key
  if (key !== 'memory') inspectorOpen.value = false
}

function openPalette(origin?: HTMLElement | null): void {
  paletteTrigger.value = origin ?? (document.activeElement as HTMLElement | null)
  paletteError.value = null
  paletteOpen.value = true
  void loadRoleStats()
}

function closePalette(): void {
  paletteOpen.value = false
  const target = paletteTrigger.value
  paletteTrigger.value = null
  // 关闭后焦点回触发按钮（U15）
  requestAnimationFrame(() => target?.focus?.())
}

async function onPaletteSelect(roleId: string): Promise<void> {
  if (roleId !== activeRoleId.value) await selectRole(roleId)
  await loadRoleStats()
}

async function onPaletteCreate(name: string): Promise<void> {
  const role = await run(() =>
    window.bridge.createRole({ name: name.trim() })
  )
  if (!role) {
    paletteError.value = error.value
    return
  }
  paletteError.value = null
  await run(async () => {
    await loadRoles()
    await selectRole(role.id)
    await loadRoleStats()
  })
  paletteOpen.value = false
  requestAnimationFrame(() => paletteTrigger.value?.focus?.())
}

function toggleInspector(): void {
  toggleInspectorState()
  if (!inspectorOpen.value) focusInspectorTrigger()
}

function closeInspector(): void {
  if (!inspectorOpen.value) return
  inspectorOpen.value = false
  focusInspectorTrigger()
}

/** 关闭后焦点回开关按钮（U19） */
function focusInspectorTrigger(): void {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('[data-test="inspector-toggle"]')?.focus()
  })
}

/** 列表模式下要改分支：打开浮层树（U16），选完即关 */
function openBranchPicker(): void {
  floatTreeOpen.value = !floatTreeOpen.value
}

function onFloatTreeSelect(branchId: string): void {
  if (branchId === editorBranchId.value) return
  ensureDraftTab()
  draft.primaryBranchId = branchId
}

function onEditorText(field: 'title' | 'bodyMd', value: string): void {
  ensureDraftTab()
  draft[field] = value
}

function onGlobalKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    if (paletteOpen.value) closePalette()
    else openPalette(document.querySelector<HTMLElement>('[data-test="role-avatar"]'))
    return
  }
  if (event.key === 'Escape') {
    if (paletteOpen.value) return
    if (propertiesPopoverOpen.value) { event.preventDefault(); closePopover(); return }
    if (inspectorOpen.value) {
      event.preventDefault()
      closeInspector()
      return
    }
    if (floatTreeOpen.value) {
      event.preventDefault()
      floatTreeOpen.value = false
    }
  }
}

function toggleCollapse(branchId: string): void {
  collapsedIds.value = collapsedIds.value.includes(branchId)
    ? collapsedIds.value.filter((id) => id !== branchId)
    : [...collapsedIds.value, branchId]
}

function toggleSort(key: 'title' | 'updated' | 'fields'): void {
  if (sortKey.value === key) {
    sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortKey.value = key
    sortDir.value = key === 'title' ? 'asc' : 'desc'
  }
}

function startCreateBranch(parentId = activeBranchId.value): void {
  creatingBranchParentId.value = parentId || null
  newBranchName.value = ''
  creatingBranch.value = true
}

async function createBranch(name: string, parentId: string | null, inEditor = false): Promise<void> {
  const roleId = activeRoleId.value
  const tabId = activeTabId.value
  if (!roleId) return
  const branch = await run(() =>
    window.bridge.createBranch({
      roleId,
      parentId,
      name
    })
  )
  if (!branch || activeRoleId.value !== roleId) return
  creatingBranch.value = false
  newBranchName.value = ''
  await run(async () => {
    if (parentId) collapsedIds.value = collapsedIds.value.filter(id => id !== parentId)
    await loadBranches()
    if (inEditor) {
      if (activeTabId.value === tabId) onFloatTreeSelect(branch.id)
      return
    }
    activeBranchId.value = branch.id
    await Promise.all([loadEntries(), loadSide()])
  })
}

async function renameBranch(payload: { branchId: string; name: string }): Promise<void> {
  await run(async () => {
    await window.bridge.renameBranch(payload)
    await loadBranches()
  })
}

async function moveBranch(payload: { branchId: string; parentId: string | null }): Promise<void> {
  const current = branches.value.find((branch) => branch.id === payload.branchId)
  if ((current?.parentId ?? null) === payload.parentId) return
  await run(async () => {
    await window.bridge.moveBranch(payload)
    await loadBranches()
  })
}

async function deleteBranch(branch: Branch): Promise<void> {
  async function blocked(): Promise<boolean> {
    const { childBranches, entries, sideRefs, hasLocked } = await window.bridge.branchImpact(branch.id)
    /* 锁定时看不见加密条目：不能报数字，也不能把「可见 0 条」当成空分支（D51）。 */
    if (hasLocked) { error.value = `“${branch.name}”还有加密内容未显示，解锁后才能确认能不能删除。`; return true }
    if (!childBranches && !entries && !sideRefs) return false
    error.value = `“${branch.name}”包含 ${childBranches} 个子分支、${entries} 条条目、${sideRefs} 个旁支引用，当前不能直接删除。`
    return true
  }
  await run(async () => {
    if (await blocked() || !window.confirm(`“${branch.name}”是空分支。确定删除？`) || await blocked()) return
    await window.bridge.removeBranch(branch.id)
    if (activeBranchId.value === branch.id) activeBranchId.value = ''
    await loadBranches()
  })
}

const { onSecurityChange, onTemplateChange, onRoleToggle, onFieldUpdate } = useDraftProperties({
  draft, draftTemplateId, draftFields, editingEntryId, activeTemplate, ensureDraftTab
})

/** 文件选择与拖拽附件共用 usePasteImages 落盘流程。 */
const { paste: pasteImages, attach, prefetch: prefetchBodyAttachments } = usePasteImages({
  currentEntryId: () => currentEntryId.value,
  bodyMd: () => draft.bodyMd,
  setBodyMd: (v) => (draft.bodyMd = v),
  attachments: () => attachments.value,
  reloadAttachments: async (id) => {
    attachments.value = await window.bridge.listAttachments(id)
  },
  run,
  setError: (m) => (error.value = m)
})

async function addRef(payload: { branchId: string; note: string | null }): Promise<void> {
  const entryId = currentEntryId.value
  if (!entryId) return
  await run(async () => {
    await window.bridge.addRef({ entryId, branchId: payload.branchId, note: payload.note })
    await loadEntryDetails(entryId)
    await loadSide()
  })
}

/* 编辑会话（#8）：新建 / 打开 / 保存 / 清空，实现都在 useEntrySession.ts */
const { newEntry, resetEditorForRole, editEntry, saveEntry } = useEntrySession({
  readDraft,
  activeRoleId,
  activeBranchId,
  openInTab,
  openBlank,
  resetTabs,
  markSaved,
  refs,
  attachments,
  run,
  loadEntryDetails,
  prefetch: prefetchBodyAttachments,
  loadEntries,
  loadSide
})

const { saveFeedback, saveWithFeedback, saving, savingHere } = useEditorSave(
  saveEntry, canSave, running, editorTabs, activeTabId, ensureDraftTab
)
const busy = computed(() => running.value || saving.value)

const { dirtyTabIds, closingTabId, selectTab, requestCloseTab, cancelCloseTab, closeTab: closeEditorTab,
  saveThenCloseTab, discardCloseTab, confirmDiscard: confirmDiscardTabs } = useTabActions({
  tabs: editorTabs,
  activeTabId,
  isDirty: isTabDirty,
  activate: activateTab,
  close: closeTab,
  loadDetails: loadEntryDetails,
  prefetch: prefetchBodyAttachments,
  saveEntry: saveWithFeedback,
  clearEditor: () => {
    refs.value = []
    attachments.value = []
  }
})

function cancelEdit(): void {
  if (activeTabId.value) requestCloseTab(activeTabId.value)
}

async function deleteEntry(): Promise<void> {
  const entryId = editingEntryId.value
  if (!entryId) return
  if (!window.confirm('删除这条条目？（软删除，附件文件保留在磁盘上）')) return
  await run(async () => {
    await window.bridge.removeEntry(entryId)
    const removedTab = editorTabs.value.find(tab => tab.entryId === entryId)
    if (removedTab) closeEditorTab(removedTab.id)
    await Promise.all([loadEntries(), loadSide()])
  })
}

async function onHistoryRestored(entry: Entry): Promise<void> {
  const tabId = activeTabId.value
  if (!tabId || editingEntryId.value !== entry.id || isTabDirty(editorTabs.value.find(tab => tab.id === tabId)!)) return
  replaceSaved(tabId, entry)
  await Promise.all([loadEntries(), loadEntryDetails(entry.id), loadSide()])
}

async function removeRef(refId: string): Promise<void> {
  const entryId = currentEntryId.value
  await run(async () => {
    await window.bridge.removeRef(refId)
    if (entryId) await loadEntryDetails(entryId)
    await loadSide()
  })
}

async function setRefWeight(payload: { refId: string; weight: number | null }): Promise<void> {
  const entryId = currentEntryId.value
  const weight = payload.weight
  if (weight !== null && (Number.isNaN(weight) || weight < 0 || weight > 1)) {
    error.value = '权重要在 0–1 之间'
    return
  }
  await run(async () => {
    await window.bridge.setRefWeight({ refId: payload.refId, weightManual: weight })
    if (entryId) await loadEntryDetails(entryId)
  })
}

function openTemplateModal(template: Template | null): void {
  templateEditing.value = template
  templateModalOpen.value = true
}

async function saveTemplate(payload: { id: string | null; name: string; fields: TemplateFieldPayload[] }): Promise<void> {
  await run(async () => {
    if (payload.id) {
      await window.bridge.updateTemplate({ templateId: payload.id, name: payload.name, fields: payload.fields })
    } else {
      const created = await window.bridge.createTemplate({ name: payload.name, fields: payload.fields })
      await loadTemplates()
      onTemplateChange(created.id)
    }
    await loadTemplates()
    templateModalOpen.value = false
  })
}

async function deleteTemplate(templateId: string): Promise<void> {
  if (!window.confirm('删除这个模板？用过的条目不会丢数据，只是不再显示字段表。')) return
  await run(async () => {
    await window.bridge.removeTemplate(templateId)
    if (draftTemplateId.value === templateId) draftTemplateId.value = ''
    templateModalOpen.value = false
    await loadTemplates()
  })
}

async function mergeTemplate(payload: { fromId: string; toId: string }): Promise<void> {
  if (!window.confirm('合并后：旧模板独有的字段会追加到目标模板，历史条目自动指向目标模板。继续？')) return
  await run(async () => {
    await window.bridge.mergeTemplates(payload)
    if (draftTemplateId.value === payload.fromId) draftTemplateId.value = payload.toId
    templateModalOpen.value = false
    await loadTemplates()
    await loadEntries()
  })
}

function selectSideEntry(entry: Entry): void {
  void editEntry(entry)
}

async function loadAiStatus(): Promise<void> {
  aiStatus.value = await window.bridge.aiStatus()
}

async function loadMirrorStatus(): Promise<void> {
  mirrorStatus.value = await window.bridge.mirrorStatus()
}

async function onMirrorSync(): Promise<void> {
  mirrorBusy.value = true
  error.value = null
  try {
    await window.bridge.mirrorSync()
    await loadMirrorStatus()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    mirrorBusy.value = false
  }
}

async function onMirrorChooseRoot(): Promise<void> {
  mirrorBusy.value = true
  error.value = null
  try {
    const root = await window.bridge.chooseMirrorRoot()
    if (root) await loadMirrorStatus()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    mirrorBusy.value = false
  }
}

async function saveAiConfig(payload: SaveAiConfigPayload): Promise<void> {
  aiBusy.value = true
  error.value = null
  try {
    aiStatus.value = await window.bridge.saveAiConfig(payload)
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    aiBusy.value = false
  }
}

/** 批量导入确认后：分支可能新增，整体刷新一遍 */
async function onImported(): Promise<void> {
  await run(async () => {
    await loadRoles()
    await loadBranches()
    await loadTemplates()
  })
}

/** 建议树完成后关面板、刷新分支并选中新建分支。 */
async function onTreeApplied(firstBranchId: string | null): Promise<void> {
  treeSuggesterOpen.value = false
  await run(async () => {
    await loadBranches()
    if (firstBranchId) {
      await selectBranch(firstBranchId)
    }
  })
}

/** AI 确认入库后：跳到条目所在分支并直接打开它 */
async function onAiApplied(entry: Entry): Promise<void> {  await run(async () => {
    if (entry.primaryBranchId !== activeBranchId.value) {
      activeBranchId.value = entry.primaryBranchId
    }
    await loadBranches()
    await loadTemplates()
    await editEntry(entry)
  })
}

onMounted(async () => {
  window.addEventListener('keydown', onGlobalKeydown)
  await run(async () => {
    info.value = await window.bridge.getAppInfo()
    await Promise.all([loadRoles(), loadTemplates(), loadAiStatus(), loadMirrorStatus(), refreshVault()])
    await loadRoleStats()
    if (activeBranchId.value) {
      await Promise.all([loadEntries(), loadSide()])
    }
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
})
</script>

<template>
  <main class="app">
    <header class="topbar">
      <div class="brand">
        <h1>{{ APP_NAME }}</h1>
      </div>
      <div class="spacer" />
      <div class="topmeta">
        <span class="mono">
          {{ activeRole?.name ?? '未选角色' }} · {{ activeBranch?.name ?? '未选分支' }} · {{ vaultLocked ? '可见 ' : '' }}{{ entries.length }} 条
        </span>
        <span class="lock" :class="{ 'is-locked': vaultLocked }" :title="vaultLockTitle">
          <NavIcon :name="vaultStatus?.unlocked ? 'unlocked' : 'lock'" :size="11" />{{ vaultLabel }}
        </span>
      </div>
    </header>

    <div class="body">
      <IconRail
        :active-nav="activeNav"
        :active-role="activeRole"
        @select-nav="selectNav"
        @open-settings="settingsOpen = true"
        @open-palette="openPalette($event)"
      />

      <!-- 切换式侧栏：同时只显示一个面板（U14）。关系视图例外：它占满整行（S12） -->
      <ResizableSidebar v-if="!isGraphNav && !isStatsNav" :active-nav="activeNav">
        <OtherPanels
          v-if="isSearchNav || isExportNav || isVaultNav"
          :nav="activeNav" :active-role @open-palette="openPalette" :vault-locked="!vaultStatus?.unlocked"
          @open-entry="openFromSearch"
          @changed="onVaultChanged"
        />

        <MemorySidebar
          v-else-if="isMemoryNav"
          :nodes="treeNodes"
          :active-branch-id="activeBranchId"
          :weights="branchWeights"
          :accent="accent"
          :creating="creatingBranch"
          :new-name="newBranchName"
          @select="selectBranch"
          @toggle="toggleCollapse"
          @move="moveBranch"
          @rename="renameBranch"
          @delete="deleteBranch"
          @start-create="startCreateBranch"
          @cancel-create="creatingBranch = false"
          @update:new-name="newBranchName = $event"
          @create="createBranch($event, creatingBranchParentId)"
        >
          <EntryList
            :entries="sortedEntries"
            :has-locked="entriesHaveLocked" :visible-only="vaultLocked"
            :active-entry-id="editingEntryId"
            :path="branchPath"
            :sort-key="sortKey"
            :sort-dir="sortDir" :accent :branch-count="branches.length"
            :ai-disabled="aiBusy || busy" :import-disabled="busy || !activeBranchId"
            @select="editEntry"
            @sort="toggleSort"
            @new="newEntry"
            @ai="aiOpen = true"
            @import="importOpen = true"
            @select-branch="selectBranch"
            @suggest-tree="treeSuggesterOpen = true"
            @create-branch="startCreateBranch()"
          />
        </MemorySidebar>
      </ResizableSidebar>

      <ResizableEditorShell :inspector-visible="inspectorVisible" :graph="isGraphNav || isStatsNav">
        <GraphPanel v-if="isGraphNav" :active-role-id="activeRoleId" :vault-locked="vaultLocked" @open-branch="openFromGraph" @open-entry="openFromSearch" />
        <StatsPanel v-else-if="isStatsNav" :vault-locked="vaultLocked" />

        <template v-else>
        <div class="editor-col">
        <EditorTabs
          :tabs="editorTabs"
          :active-id="activeTabId"
          :dirty-ids="dirtyTabIds"
          :closing-tab-id="closingTabId"
          :live-title="draft.title"
          @activate="selectTab"
          @request-close="requestCloseTab"
          @cancel-close="cancelCloseTab"
          @save-close="saveThenCloseTab"
          @discard-close="discardCloseTab"
        />

        <EntryEditor
          :title="draft.title"
          :body-md="draft.bodyMd"
          :resolve-attachment="lookupAttachment"
          :security="draft.security"
          :can-save="canSave"
          :busy="busy"
          :saving="savingHere"
          :editing="editingEntryId !== null"
          :branch-name="editorBranch?.name ?? ''"
          :dirty="activeTabId !== null && dirtyTabIds.includes(activeTabId)"
          :save-feedback="saveFeedback"
          :inspector-open="inspectorVisible"
          :properties-open="propertiesPopoverOpen || (inspectorVisible && inspectorTab === 'properties')"
          :tab-labelled-by="activeTabId ? `editor-tab-${activeTabId}` : undefined"
          @title-change="onEditorText('title', $event)"
          @body-change="onEditorText('bodyMd', $event)"
          @paste-images="pasteImages"
          @drop-files="attach"
          @save="saveWithFeedback"
          @cancel="cancelEdit"
          @delete="deleteEntry"
          @open-templates="openTemplateModal(activeTemplate)"
          @open-properties="openProperties"
          @open-branch-picker="openBranchPicker"
          @toggle-inspector="toggleInspector"
        />
        </div>

        <EditorSurfaces
          :popover-open="propertiesPopoverOpen" :inspector-visible :inspector-tab :security="draft.security"
          :role-ids="draft.roleIds" :template-id="draftTemplateId" :fields="draftFields" :templates :roles
          :active-template :branch-name="editorBranch?.name ?? ''" :entry-id="currentEntryId"
          :primary-branch-id="currentPrimaryBranchId" :attachments :refs :side-entries :side-have-locked :visible-only="vaultLocked" :branches :busy
          :dirty="activeTabId !== null && dirtyTabIds.includes(activeTabId)"
          @close-popover="closePopover" @pin="pinProperties" @select-tab="inspectorTab = $event"
          @close-inspector="closeInspector" @unpin="unpinProperties" @security-change="onSecurityChange"
          @template-change="onTemplateChange" @role-toggle="onRoleToggle" @field-update="onFieldUpdate"
          @open-branch-picker="openBranchPicker" @add-files="attach" @add-ref="addRef" @remove-ref="removeRef"
          @set-weight="setRefWeight" @select-entry="selectSideEntry"
          @history-restored="onHistoryRestored"
        />

        <!-- 浮层树（U16）-->
        <FloatingTree
          :open="floatTreeOpen"
          :nodes="treeNodes"
          :active-branch-id="editorBranchId"
          :weights="branchWeights"
          :accent="accent"
          @close="floatTreeOpen = false"
          @select="onFloatTreeSelect"
          @toggle="toggleCollapse"
          @move="moveBranch"
          @rename="renameBranch"
          @delete="deleteBranch"
          @create="(name, parentId) => createBranch(name, parentId, true)"
        />
        </template>
      </ResizableEditorShell>
    </div>

    <RolePalette
      :open="paletteOpen"
      :roles="roles"
      :active-role-id="activeRoleId"
      :stats="roleStats"
      :error="paletteError"
      @close="closePalette"
      @select="onPaletteSelect"
      @create="onPaletteCreate"
    />

    <!-- 建议分支树（S13）：从空状态打开，改完确认才建分支 -->
    <TreeSuggester
      :open="treeSuggesterOpen"
      :role="activeRole"
      @close="treeSuggesterOpen = false"
      @applied="onTreeApplied"
    />

    <SettingsPanel
      :open="settingsOpen"
      :info="info"
      :role-count="roles.length"
      :branch-count="branches.length"
      :entry-count="entries.length"
      :visible-only="vaultLocked"
      :ai-status="aiStatus"
      :ai-busy="aiBusy"
      :mirror-status="mirrorStatus"
      :mirror-busy="mirrorBusy"
      @close="settingsOpen = false"
      @save-ai="saveAiConfig"
      @mirror-sync="onMirrorSync"
      @mirror-choose-root="onMirrorChooseRoot"
    />

    <ImportModal
      :open="importOpen"
      :role-id="activeRoleId"
      :branch-id="activeBranchId || null"
      :branch-name="activeBranch?.name ?? ''"
      :key-configured="aiStatus?.keyConfigured ?? false"
      @close="importOpen = false"
      @imported="onImported"
    />

    <AiExtractModal
      :open="aiOpen"
      :role-id="activeRoleId"
      :branch-id="activeBranchId || null"
      :branch-name="activeBranch?.name ?? ''"
      :branch-sensitive="aiBranchSensitive"
      :branches="branches"
      :templates="templates"
      :roles="roles"
      :key-configured="aiStatus?.keyConfigured ?? false"
      @close="aiOpen = false"
      @applied="onAiApplied"
    />

    <TemplateModal
      :open="templateModalOpen"
      :template="templateEditing"
      :templates="templates"
      :busy="busy"
      @close="templateModalOpen = false"
      @save="saveTemplate"
      @delete="deleteTemplate"
      @merge="mergeTemplate"
    />

    <p v-if="error" class="error" @click="error = null">{{ error }}</p>
  </main>
</template>

<style scoped>
.app {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
}

.topbar {
  height: 44px;
  flex: 0 0 44px;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 16px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

.brand {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.brand h1 {
font-size: var(--fs-lg);
  font-weight: 600;
  letter-spacing: 0.01em;
}

.spacer {
  flex: 1;
}

.topmeta {
  display: flex;
  align-items: center;
  gap: 10px;
font-size: var(--fs-sm);
  color: var(--dim);
}

.mono {
  font-family: var(--font-mono);
}

.lock {
  display: inline-flex;
  align-items: center;
  gap: 5px;
font-size: var(--fs-sm);
  color: var(--muted);
  border: 1px solid var(--line-strong);
  border-radius: 3px;
  padding: 2px 8px;
}

.lock :deep(svg) {
  color: var(--accent);
}

.body {
  flex: 1;
  display: flex;
  min-height: 0;
}

/* 标签栏 + 编辑器同列（#8）：`.center` 是横向 flex，这里再竖一层 */
.editor-col {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  /* 左边不给 padding：`.editor` 自己已经有 14px，再加会翻倍 */
  padding-top: 8px;
}

.inspector {
  position: absolute;
  right: 0;
  top: 0;
  bottom: 0;
}

.error {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  margin: 0;
  padding: 8px 16px;
  background: rgba(214, 96, 96, 0.16);
  border-top: 1px solid rgba(214, 96, 96, 0.4);
  color: #f0b3b3;
font-size: var(--fs-md);
  cursor: pointer;
  z-index: 50;
}
</style>
