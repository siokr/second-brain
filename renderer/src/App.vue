<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { APP_NAME, type AppInfo } from '@shared/app-info'
import type { AiStatus, SaveAiConfigPayload } from '@shared/ai'
import type { Attachment, Branch, Entry, FieldValue, Role, SecurityLevel, Template } from '@shared/domain'
import type { MirrorStatus, RefDetail, RoleStats, SideEntry, TemplateFieldPayload, VaultStatus } from '@shared/ipc'
import { roleColor } from './lib/colors'
import { buildTreeNodes } from './lib/tree'
import { NAV_WIDTH, isPlanned, type NavKey } from './lib/nav'
import AiExtractModal from './components/AiExtractModal.vue'
import BranchTree from './components/BranchTree.vue'
import DetailPane from './components/DetailPane.vue'
import EntryEditor from './components/EntryEditor.vue'
import EntryList from './components/EntryList.vue'
import FloatingTree from './components/FloatingTree.vue'
import IconRail from './components/IconRail.vue'
import ImportModal from './components/ImportModal.vue'
import NavIcon from './components/NavIcon.vue'
import PlannedPanel from './components/PlannedPanel.vue'
import VaultPanel from './components/VaultPanel.vue'
import ExportPanel from './components/ExportPanel.vue'
import SearchPanel from './components/SearchPanel.vue'
import GraphPanel from './components/GraphPanel.vue'
import TreeSuggester from './components/TreeSuggester.vue'
import RolePalette from './components/RolePalette.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import TemplateModal from './components/TemplateModal.vue'

const info = ref<AppInfo | null>(null)
const roles = ref<Role[]>([])
const branches = ref<Branch[]>([])
const branchWeights = ref<Record<string, number>>({})
const templates = ref<Template[]>([])
const entries = ref<Entry[]>([])
const sideEntries = ref<SideEntry[]>([])
const refs = ref<RefDetail[]>([])
const attachments = ref<Attachment[]>([])
const pendingFiles = ref<File[]>([])

const activeRoleId = ref('')
const activeBranchId = ref('')
const collapsedIds = ref<string[]>([])
const sortKey = ref<'title' | 'updated' | 'fields'>('updated')
const sortDir = ref<'asc' | 'desc'>('desc')

const editingEntryId = ref<string | null>(null)
const savedEntry = ref<Entry | null>(null)

const draft = reactive({
  title: '',
  bodyMd: '',
  security: 'public' as SecurityLevel,
  roleIds: [] as string[]
})
const draftTemplateId = ref('')
const draftFields = ref<Record<string, FieldValue>>({})

const busy = ref(false)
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
  () => activeBranch.value !== null && (activeBranch.value.security === 'encrypted' || activeBranch.value.security === 'strict')
)

const creatingBranch = ref(false)
const newBranchName = ref('')

/* ── S4.6 结构（U14–U20）────────────────────────────────── */
/** 左栏当前选中的功能；侧栏内容由它决定，同时只显示一个面板 */
const activeNav = ref<NavKey>('memory')
/** 角色命令面板（U15）：Ctrl+K / 点头像 */
const paletteOpen = ref(false)
/** 浮层树（U16）：列表模式下点「选择分支」唤出 */
const floatTreeOpen = ref(false)
/** 覆盖式 inspector（U19）：默认关闭，打开时编辑器让出 300px */
const inspectorOpen = ref(false)
/** 保险库状态（S8.3）：主密钥永不过桥，这里只存状态 */
const vaultStatus = ref<VaultStatus | null>(null)

/**
 * 顶部锁定徽标的文案（S8.3 接上真实状态）。
 * 四种情况分开说，因为它们对用户意味着完全不同的下一步：
 * - 没设置过主密码 → 去设置
 * - 锁定 → 去解锁
 * - 解锁 → 可以正常读写加密分支
 * - 状态还没取到 → 不撒谎，显示「…」
 */
const vaultLabel = computed(() => {
  const s = vaultStatus.value
  if (!s) return '保险库…'
  if (!s.initialized) return '未设主密码'
  if (!s.unlocked) {
    return s.encryptedBranchCount > 0 ? `已锁定 · ${s.encryptedBranchCount} 个加密分支` : '已锁定'
  }
  return s.session ? `已解锁 · ${s.session.daysLeft} 天` : '已解锁'
})

const vaultLocked = computed(() => {
  const s = vaultStatus.value
  return Boolean(s && s.initialized && !s.unlocked)
})

const vaultLockTitle = computed(() => {
  const s = vaultStatus.value
  if (!s) return '正在读取保险库状态'
  if (!s.initialized) return '还没有设置主密码，点左侧保险库图标去设置'
  if (!s.unlocked) return '保险库已锁定，点左侧保险库图标解锁'
  return s.session ? `已解锁，免密登录还剩 ${s.session.daysLeft} 天` : '已解锁（未启用免密登录）'
})

/** 每个角色的 分支数 / 条目数，命令面板用；一次往返拿全（U20） */
const roleStats = ref<RoleStats[]>([])
const paletteError = ref<string | null>(null)

const paletteTrigger = ref<HTMLElement | null>(null)

/** 侧栏宽度随导航变（记忆 280 / 树 240） */
const sidebarWidth = computed(() => NAV_WIDTH[activeNav.value])
const plannedNav = computed(() => isPlanned(activeNav.value))
const isTreeNav = computed(() => activeNav.value === 'tree')
const isVaultNav = computed(() => activeNav.value === 'vault')
const isExportNav = computed(() => activeNav.value === 'export')
const isSearchNav = computed(() => activeNav.value === 'search')
const isGraphNav = computed(() => activeNav.value === 'graph')
const sideLabel = computed(() => {
  switch (activeNav.value) {
    case 'memory':
      return '条目'
    case 'tree':
      return '分支'
    case 'search':
      return '搜索'
    case 'graph':
      return '关系视图'
    case 'vault':
      return '保险库'
    default:
      return '导出'
  }
})

const activeRole = computed(() => roles.value.find((role) => role.id === activeRoleId.value) ?? null)
const activeBranch = computed(() => branches.value.find((branch) => branch.id === activeBranchId.value) ?? null)
const activeTemplate = computed(
  () => templates.value.find((template) => template.id === draftTemplateId.value) ?? null
)
const accent = computed(() => (activeRole.value ? roleColor(activeRole.value) : '#d8a657'))

/** 树节点：深度 + 是否有子节点 + 是否折叠 + 是否同级最后一个（画引导线用） */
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

const currentEntryId = computed(() => editingEntryId.value ?? savedEntry.value?.id ?? null)
const currentPrimaryBranchId = computed(() => {
  const entry = editingEntryId.value
    ? entries.value.find((item) => item.id === editingEntryId.value)
    : savedEntry.value
  return entry?.primaryBranchId ?? null
})
const canSave = computed(() => draft.title.trim().length > 0 && activeBranchId.value !== '')

async function run<T>(task: () => Promise<T>): Promise<T | null> {
  busy.value = true
  error.value = null
  try {
    return await task()
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
    return null
  } finally {
    busy.value = false
  }
}

async function loadRoles(): Promise<void> {
  roles.value = await window.bridge.listRoles()
  if (!activeRoleId.value && roles.value[0]) await selectRole(roles.value[0].id)
}

/** 命令面板的统计（U20）：一次往返 */
/** 刷新保险库状态；顶部锁定徽标与面板都用它 */
async function refreshVault(): Promise<void> {
  try {
    vaultStatus.value = await window.bridge.vaultStatus()
  } catch {
    vaultStatus.value = null
  }
}

async function loadRoleStats(): Promise<void> {
  try {
    roleStats.value = await window.bridge.roleStats()
  } catch {
    // 统计失败不该拦住切角色，面板里显示 "—" 就够
    roleStats.value = []
  }
}

async function loadBranches(): Promise<void> {
  if (!activeRoleId.value) {
    branches.value = []
    branchWeights.value = {}
    return
  }
  branches.value = await window.bridge.listBranches(activeRoleId.value)
  branchWeights.value = await window.bridge.branchWeights(activeRoleId.value)
  if (!branches.value.some((branch) => branch.id === activeBranchId.value)) {
    activeBranchId.value = branches.value[0]?.id ?? ''
  }
  await Promise.all([loadEntries(), loadSide()])
}

async function loadEntries(): Promise<void> {
  entries.value = activeBranchId.value ? await window.bridge.listEntries(activeBranchId.value) : []
}

async function loadSide(): Promise<void> {
  sideEntries.value = activeBranchId.value ? await window.bridge.listSideEntries(activeBranchId.value) : []
}

async function loadTemplates(): Promise<void> {
  templates.value = await window.bridge.listTemplates()
}

async function loadEntryDetails(entryId: string): Promise<void> {
  const [refList, files] = await Promise.all([
    window.bridge.listRefs(entryId),
    window.bridge.listAttachments(entryId)
  ])
  refs.value = refList
  attachments.value = files
}

async function selectRole(roleId: string): Promise<void> {
  activeRoleId.value = roleId
  activeBranchId.value = ''
  cancelEdit()
  await run(loadBranches)
}

async function selectBranch(branchId: string): Promise<void> {
  activeBranchId.value = branchId
  cancelEdit()
  await run(async () => {
    await Promise.all([loadEntries(), loadSide()])
    await window.bridge.touchVisit('branch', branchId)
  })
}

/* ── S4.6 结构行为（U14–U20）────────────────────────────── */

/**
 * 从搜索结果打开一条条目（S11）。
 *
 * 必须做三件事：
 * 1. 切到那条条目所在的分支（否则列表里看不到它）
 * 2. 切到「记忆」导航（否则搜索面板还占着侧栏）
 * 3. 打开编辑器
 *
 * 少任何一步，用户点了搜索结果会觉得"没反应"。
 */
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


/**
 * 从关系视图点一个分支节点（S12）。
 *
 * 和搜索结果同一个道理：只切分支不切导航，用户还停在关系图上，
 * 会觉得"点了没反应"。所以两件事一起做：切分支 + 切到「记忆」。
 */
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
  inspectorOpen.value = !inspectorOpen.value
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
  floatTreeOpen.value = false
  void selectBranch(branchId)
}

/** 全局快捷键：Ctrl+K 命令面板、Esc 关浮层 */
function onGlobalKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    if (paletteOpen.value) closePalette()
    else openPalette(document.querySelector<HTMLElement>('[data-test="role-avatar"]'))
    return
  }
  if (event.key === 'Escape') {
    if (paletteOpen.value) return // 面板自己处理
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

async function createBranch(name: string): Promise<void> {
  if (!activeRoleId.value) return
  const branch = await run(() =>
    window.bridge.createBranch({
      roleId: activeRoleId.value,
      parentId: activeBranchId.value || null,
      name
    })
  )
  if (!branch) return
  creatingBranch.value = false
  newBranchName.value = ''
  await run(async () => {
    await loadBranches()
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
  if (!window.confirm(`删除分支「${branch.name}」？\n有子分支、条目或旁支引用时会被拒绝。`)) return
  await run(async () => {
    await window.bridge.removeBranch(branch.id)
    if (activeBranchId.value === branch.id) activeBranchId.value = ''
    await loadBranches()
  })
}

function newEntry(): void {
  cancelEdit()
  draft.title = ''
  draft.bodyMd = ''
  draft.roleIds = activeRoleId.value ? [activeRoleId.value] : []
  draft.security = 'public'
  draftTemplateId.value = ''
  draftFields.value = {}
}

function cancelEdit(): void {
  editingEntryId.value = null
  savedEntry.value = null
  refs.value = []
  attachments.value = []
  pendingFiles.value = []
}

async function editEntry(entry: Entry): Promise<void> {
  editingEntryId.value = entry.id
  savedEntry.value = null
  draft.title = entry.title
  draft.bodyMd = entry.bodyMd
  draft.security = entry.security
  draft.roleIds = [...entry.roleIds]
  draftTemplateId.value = entry.templateId ?? ''
  draftFields.value = { ...entry.fields }
  await run(() => loadEntryDetails(entry.id))
}

async function saveEntry(): Promise<void> {
  if (!canSave.value) return
  await run(async () => {
    const base = {
      title: draft.title.trim(),
      bodyMd: draft.bodyMd,
      security: draft.security,
      roleIds: [...draft.roleIds],
      templateId: draftTemplateId.value || null,
      fields: { ...draftFields.value }
    }

    if (editingEntryId.value) {
      const entry = await window.bridge.updateEntry({ entryId: editingEntryId.value, ...base })
      savedEntry.value = entry
      await Promise.all([loadEntries(), loadSide()])
      return
    }

    const entry = await window.bridge.createEntry({ primaryBranchId: activeBranchId.value, ...base })
    savedEntry.value = entry
    await Promise.all([loadEntries(), loadSide()])
    draft.title = ''
    draft.bodyMd = ''
    draftFields.value = {}
    pendingFiles.value = []
  })
}

async function deleteEntry(): Promise<void> {
  const entryId = editingEntryId.value
  if (!entryId) return
  if (!window.confirm('删除这条条目？（软删除，附件文件保留在磁盘上）')) return
  await run(async () => {
    await window.bridge.removeEntry(entryId)
    cancelEdit()
    await Promise.all([loadEntries(), loadSide()])
  })
}

function onTemplateChange(value: string): void {
  draftTemplateId.value = value
  const next: Record<string, FieldValue> = {}
  for (const field of activeTemplate.value?.fields ?? []) {
    if (field.key in draftFields.value) next[field.key] = draftFields.value[field.key] ?? null
  }
  draftFields.value = next
}

function onRoleToggle(payload: { roleId: string; on: boolean }): void {
  draft.roleIds = payload.on
    ? [...draft.roleIds, payload.roleId]
    : draft.roleIds.filter((id) => id !== payload.roleId)
}

function onFieldUpdate(payload: { key: string; value: FieldValue }): void {
  draftFields.value = { ...draftFields.value, [payload.key]: payload.value }
}

async function addFiles(files: FileList): Promise<void> {
  const target = currentEntryId.value
  if (!target) {
    error.value = '先把条目保存下来，附件才有地方挂'
    return
  }
  await run(async () => {
    for (const file of Array.from(files)) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      await window.bridge.addAttachment({
        entryId: target,
        filename: file.name,
        mime: file.type || null,
        bytes
      })
    }
    attachments.value = await window.bridge.listAttachments(target)
  })
}

async function addRef(payload: { branchId: string; note: string | null }): Promise<void> {
  const entryId = currentEntryId.value
  if (!entryId) return
  await run(async () => {
    await window.bridge.addRef({ entryId, branchId: payload.branchId, note: payload.note })
    await loadEntryDetails(entryId)
    await loadSide()
  })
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

/**
 * 建议树建好之后（S13）。
 *
 * 三件事缺一不可：关面板、刷新分支、跳到第一个新建的分支——
 * 只关面板的话用户会看到一个还是空白的界面，以为没生效。
 */
async function onTreeApplied(firstBranchId: string | null): Promise<void> {
  treeSuggesterOpen.value = false
  await run(async () => {
    await loadBranches()
    if (firstBranchId) {
      await selectBranch(firstBranchId)
    }
  })
}

/** 空状态里的「手动建第一个」：切到分支树并直接进入新建状态 */
function startManualBranch(): void {
  activeNav.value = 'tree'
  creatingBranch.value = true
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
        <span class="stage">{{ info?.stage ?? 'S4.6 · 导航重构' }}</span>
        <h1>{{ APP_NAME }}</h1>
      </div>
      <div class="spacer" />
      <div class="topmeta">
        <span class="mono">
          {{ activeRole?.name ?? '未选角色' }} · {{ activeBranch?.name ?? '未选分支' }} · {{ entries.length }} 条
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

      <!-- 切换式侧栏：同时只显示一个面板（U14）
           关系视图例外：图需要横向空间，280px 里画不出可读的树，
           所以它占满整行，不显示侧栏（S12） -->
      <aside v-if="!isGraphNav" class="side" :style="{ width: sidebarWidth + 'px' }">
        <template v-if="isSearchNav">
          <div class="side-head">
            <span class="label">搜索</span>
          </div>
          <SearchPanel @open-entry="openFromSearch" />
        </template>

        <template v-else-if="isExportNav">
          <div class="side-head">
            <span class="label">导出</span>
          </div>
          <ExportPanel @changed="refreshVault" />
        </template>

        <template v-else-if="isVaultNav">
          <div class="side-head">
            <span class="label">保险库</span>
          </div>
          <VaultPanel @changed="refreshVault" />
        </template>

        <template v-else-if="plannedNav">
          <div class="side-head">
            <span class="label">{{ sideLabel }}</span>
          </div>
          <PlannedPanel :nav-key="activeNav" />
        </template>

        <BranchTree
          v-else-if="isTreeNav"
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
          @start-create="creatingBranch = true"
          @cancel-create="creatingBranch = false"
          @update:new-name="newBranchName = $event"
          @create="createBranch"
        />

        <EntryList
          v-else
          :entries="sortedEntries"
          :active-entry-id="editingEntryId"
          :path="branchPath"
          :sort-key="sortKey"
          :sort-dir="sortDir"
          :accent="accent"
          :branch-count="branches.length"
          @select="editEntry"
          @sort="toggleSort"
          @new="newEntry"
          @ai="aiOpen = true"
          @import="importOpen = true"
          @select-branch="selectBranch"
          @suggest-tree="treeSuggesterOpen = true"
          @create-branch="startManualBranch"
        />
      </aside>

      <!-- 编辑器：inspector 打开时用 padding-right 让出 300px（U19：让出，不是盖上） -->
      <main class="center" :class="{ 'insp-open': inspectorOpen && !isGraphNav }">
        <!-- 关系视图占满整行（S12）：图要横向空间，280px 里画不出能读的树 -->
        <GraphPanel v-if="isGraphNav" @open-branch="openFromGraph" />

        <template v-else>
        <EntryEditor
          :title="draft.title"
          :body-md="draft.bodyMd"
          :security="draft.security"
          :role-ids="draft.roleIds"
          :template-id="draftTemplateId"
          :fields="draftFields"
          :templates="templates"
          :roles="roles"
          :active-template="activeTemplate"
          :can-save="canSave"
          :busy="busy"
          :editing="editingEntryId !== null"
          :branch-name="activeBranch?.name ?? ''"
          :saved-title="savedEntry?.title ?? null"
          :can-inspect="currentEntryId !== null"
          :inspector-open="inspectorOpen"
          @update:title="draft.title = $event"
          @title-change="draft.title = $event"
          @body-change="draft.bodyMd = $event"
          @security-change="draft.security = $event"
          @template-change="onTemplateChange"
          @role-toggle="onRoleToggle"
          @field-update="onFieldUpdate"
          @save="saveEntry"
          @cancel="cancelEdit"
          @delete="deleteEntry"
          @open-templates="openTemplateModal(activeTemplate)"
          @open-branch-picker="openBranchPicker"
          @toggle-inspector="toggleInspector"
        />

        <DetailPane
          v-if="inspectorOpen"
          class="inspector"
          :entry-id="currentEntryId"
          :primary-branch-id="currentPrimaryBranchId"
          :attachments="attachments"
          :refs="refs"
          :side-entries="sideEntries"
          :branches="branches"
          :busy="busy"
          @add-files="addFiles"
          @add-ref="addRef"
          @remove-ref="removeRef"
          @set-weight="setRefWeight"
          @select-entry="selectSideEntry"
          @close="closeInspector"
        />

        <!-- 浮层树（U16）：挂在编辑器内，可拖动、可关、选完即关 -->
        <FloatingTree
          :open="floatTreeOpen"
          :nodes="treeNodes"
          :active-branch-id="activeBranchId"
          :weights="branchWeights"
          :accent="accent"
          @close="floatTreeOpen = false"
          @select="onFloatTreeSelect"
          @toggle="toggleCollapse"
          @move="moveBranch"
          @rename="renameBranch"
          @delete="deleteBranch"
        />
        </template>
      </main>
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
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.stage {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--accent);
  border: 1px solid rgba(216, 166, 87, 0.35);
  border-radius: 2px;
  padding: 1px 5px;
}

.spacer {
  flex: 1;
}

.topmeta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11px;
  color: var(--dim);
}

.mono {
  font-family: var(--font-mono);
}

.lock {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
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

/* 切换式侧栏：宽度由 activeNav 决定（记忆 280 / 树 240） */
.side {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--line);
  background: var(--bg);
  overflow: hidden;
}

.side-head {
  height: 30px;
  flex: 0 0 30px;
  display: flex;
  align-items: center;
  padding: 0 10px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

.side-head .label {
  font-size: 10px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--dim);
}

.center {
  flex: 1;
  min-width: 0;
  display: flex;
  min-height: 0;
  position: relative;
}

/*
 * inspector 打开时让出宽度（U19：让出不是盖上）。
 * 用 padding-right 而不是给 DetailPane 留一个 flex 列，
 * 这样编辑器内容也跟着收窄，正文不会被盖住。
 * 宽度取 --inspector-w，与 DetailPane 的 width 同源（base.css 定义）。
 */
.center.insp-open {
  padding-right: var(--inspector-w);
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
  font-size: 12px;
  cursor: pointer;
  z-index: 50;
}
</style>
