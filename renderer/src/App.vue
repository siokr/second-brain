<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { APP_NAME, type AppInfo } from '@shared/app-info'
import {
  SECURITY_LEVELS,
  TEMPLATE_FIELD_LABEL,
  type Attachment,
  type Branch,
  type Entry,
  type FieldValue,
  type Role,
  type SecurityLevel,
  type Template,
  type TemplateFieldType
} from '@shared/domain'
import type { RefDetail, SideEntry, TemplateFieldPayload } from '@shared/ipc'
import { renderMarkdown } from './lib/markdown'
import FieldTable from './components/FieldTable.vue'

const SECURITY_LABEL: Record<SecurityLevel, string> = {
  public: '公开',
  shared: '可展示',
  encrypted: '加密',
  strict: '严密'
}

const info = ref<AppInfo | null>(null)
const roles = ref<Role[]>([])
const branches = ref<Branch[]>([])
const branchWeights = ref<Record<string, number>>({})
const entries = ref<Entry[]>([])
const sideEntries = ref<SideEntry[]>([])
const showSide = ref(false)
const activeRoleId = ref('')
const activeBranchId = ref('')
const error = ref<string | null>(null)
const busy = ref(false)

const newRoleName = ref('')
const newBranchName = ref('')
const newBranchParent = ref('')

const draggedBranchId = ref('')
const dropTargetId = ref<string | null>(null)
const editingBranchId = ref('')
const editingName = ref('')

const selectedEntry = ref<Entry | null>(null)
const refs = ref<RefDetail[]>([])
const refBranchId = ref('')
const refNote = ref('')

const draft = reactive({
  title: '',
  bodyMd: '',
  security: 'public' as SecurityLevel,
  roleIds: [] as string[]
})

const preview = ref(false)
const pendingFiles = ref<File[]>([])
const savedEntry = ref<Entry | null>(null)
const savedAttachments = ref<Attachment[]>([])
const lastAttachmentPath = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

// ── 模板与字段表 ───────────────────────────────────────
const templates = ref<Template[]>([])
const draftTemplateId = ref('')
const draftFields = ref<Record<string, FieldValue>>({})
const editingEntryId = ref<string | null>(null)

interface FieldRow {
  key: string
  label: string
  type: TemplateFieldType
  optionsText: string
  max: number
}

const templateModalOpen = ref(false)
const templateEditingId = ref<string | null>(null)
const templateName = ref('')
const templateRows = ref<FieldRow[]>([])
const mergeTargetId = ref('')

const activeTemplate = computed(
  () => templates.value.find((template) => template.id === draftTemplateId.value) ?? null
)

function openPicker(): void {
  fileInput.value?.click()
}

interface BranchNode {
  branch: Branch
  depth: number
}

const branchTree = computed<BranchNode[]>(() => {
  const byParent = new Map<string | null, Branch[]>()
  for (const branch of branches.value) {
    const key = branch.parentId ?? null
    const list = byParent.get(key) ?? []
    list.push(branch)
    byParent.set(key, list)
  }

  const out: BranchNode[] = []
  const walk = (parentId: string | null, depth: number): void => {
    for (const branch of (byParent.get(parentId) ?? []).sort((a, b) => a.sort - b.sort)) {
      out.push({ branch, depth })
      walk(branch.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
})

const activeRole = computed(() => roles.value.find((role) => role.id === activeRoleId.value) ?? null)
const activeBranch = computed(() => branches.value.find((branch) => branch.id === activeBranchId.value) ?? null)
const rendered = computed(() => renderMarkdown(draft.bodyMd))
const canSave = computed(() => draft.title.trim().length > 0 && activeBranchId.value !== '')

function weightPercent(branchId: string): string {
  const weight = branchWeights.value[branchId] ?? 0
  return `${Math.round(weight * 100)}%`
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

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
  if (!activeRoleId.value && roles.value[0]) {
    await selectRole(roles.value[0].id)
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
  newBranchParent.value = ''
  await loadEntries()
  await loadSide()
}

async function loadEntries(): Promise<void> {
  entries.value = activeBranchId.value ? await window.bridge.listEntries(activeBranchId.value) : []
}

async function loadSide(): Promise<void> {
  sideEntries.value = activeBranchId.value ? await window.bridge.listSideEntries(activeBranchId.value) : []
  showSide.value = false
}

async function loadRefs(entryId: string): Promise<void> {
  refs.value = await window.bridge.listRefs(entryId)
  if (!refBranchId.value) {
    refBranchId.value = branches.value.find((branch) => branch.id !== selectedEntry.value?.primaryBranchId)?.id ?? ''
  }
}

async function selectRole(roleId: string): Promise<void> {
  activeRoleId.value = roleId
  activeBranchId.value = ''
  selectedEntry.value = null
  await run(loadBranches)
}

async function selectBranch(branchId: string): Promise<void> {
  activeBranchId.value = branchId
  selectedEntry.value = null
  await run(async () => {
    await loadEntries()
    await loadSide()
    await window.bridge.touchVisit('branch', branchId)
  })
}

async function selectEntry(entry: Entry): Promise<void> {
  selectedEntry.value = entry
  refBranchId.value = ''
  refNote.value = ''
  await run(() => loadRefs(entry.id))
}

function backToList(): void {
  selectedEntry.value = null
  refs.value = []
}

async function createRole(): Promise<void> {
  const name = newRoleName.value.trim()
  if (!name) return
  const role = await run(() => window.bridge.createRole({ name }))
  if (!role) return
  newRoleName.value = ''
  await run(async () => {
    await loadRoles()
    await selectRole(role.id)
  })
}

async function createBranch(): Promise<void> {
  const name = newBranchName.value.trim()
  if (!name || !activeRoleId.value) return
  const branch = await run(() =>
    window.bridge.createBranch({
      roleId: activeRoleId.value,
      parentId: newBranchParent.value || null,
      name
    })
  )
  if (!branch) return
  newBranchName.value = ''
  await run(async () => {
    await loadBranches()
    activeBranchId.value = branch.id
    await loadEntries()
    await loadSide()
  })
}

// ── 分支树：拖拽 / 重命名 / 删除 ─────────────────────────
function onDragStart(branchId: string, event: DragEvent): void {
  draggedBranchId.value = branchId
  event.dataTransfer?.setData('text/plain', branchId)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

async function dropOn(parentId: string | null): Promise<void> {
  const id = draggedBranchId.value
  draggedBranchId.value = ''
  dropTargetId.value = null
  if (!id) return
  const currentParent = branches.value.find((branch) => branch.id === id)?.parentId ?? null
  if (currentParent === parentId) return

  await run(async () => {
    await window.bridge.moveBranch({ branchId: id, parentId })
    await loadBranches()
  })
}

function startRename(branch: Branch): void {
  editingBranchId.value = branch.id
  editingName.value = branch.name
}

async function commitRename(): Promise<void> {
  const id = editingBranchId.value
  const name = editingName.value.trim()
  editingBranchId.value = ''
  if (!id || !name) return
  await run(async () => {
    await window.bridge.renameBranch({ branchId: id, name })
    await loadBranches()
  })
}

async function deleteBranch(branch: Branch): Promise<void> {
  const ok = window.confirm(`删除分支「${branch.name}」？\n有子分支、条目或旁支引用时会被拒绝。`)
  if (!ok) return
  await run(async () => {
    await window.bridge.removeBranch(branch.id)
    if (activeBranchId.value === branch.id) activeBranchId.value = ''
    await loadBranches()
  })
}

// ── 旁支引用 ────────────────────────────────────────────
async function addRef(): Promise<void> {
  const entry = selectedEntry.value
  if (!entry || !refBranchId.value) return
  await run(async () => {
    await window.bridge.addRef({
      entryId: entry.id,
      branchId: refBranchId.value,
      note: refNote.value.trim() || null
    })
    refNote.value = ''
    refBranchId.value = ''
    await loadRefs(entry.id)
    await loadSide()
  })
}

async function removeRefById(refId: string): Promise<void> {
  await run(async () => {
    await window.bridge.removeRef(refId)
    if (selectedEntry.value) await loadRefs(selectedEntry.value.id)
    await loadSide()
  })
}

/** 手填权重：空字符串 = 清掉，回到自动 */
async function changeRefWeight(ref: RefDetail, event: Event): Promise<void> {
  const raw = (event.target as HTMLInputElement).value.trim()
  const weight = raw === '' ? null : Number(raw)
  if (weight !== null && (Number.isNaN(weight) || weight < 0 || weight > 1)) {
    error.value = '权重要在 0–1 之间'
    return
  }
  await run(async () => {
    await window.bridge.setRefWeight({ refId: ref.id, weightManual: weight })
    if (selectedEntry.value) await loadRefs(selectedEntry.value.id)
  })
}

// ── 条目与附件 ──────────────────────────────────────────
function addFiles(files: FileList | null): void {
  if (!files || files.length === 0) return
  if (!savedEntry.value) {
    error.value = '先把条目保存下来，附件才有地方挂'
    return
  }
  pendingFiles.value = [...pendingFiles.value, ...Array.from(files)]
  void flushPending()
}

async function flushPending(): Promise<void> {
  const entry = savedEntry.value
  if (!entry || pendingFiles.value.length === 0) return
  const files = pendingFiles.value
  pendingFiles.value = []

  await run(async () => {
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const result = await window.bridge.addAttachment({
        entryId: entry.id,
        filename: file.name,
        mime: file.type || null,
        bytes
      })
      lastAttachmentPath.value = result.path
    }
    savedAttachments.value = await window.bridge.listAttachments(entry.id)
  })
}

// ── 模板与字段表（S4）──────────────────────────────────
async function loadTemplates(): Promise<void> {
  templates.value = await window.bridge.listTemplates()
}

/** 换模板：同名字段已填的值保留 */
function onTemplateChange(): void {
  const keep = draftFields.value
  const next: Record<string, FieldValue> = {}
  for (const field of activeTemplate.value?.fields ?? []) {
    if (field.key in keep) next[field.key] = keep[field.key] ?? null
  }
  draftFields.value = next
}

function newFieldRow(): FieldRow {
  return { key: '', label: '', type: 'text', optionsText: '', max: 5 }
}

function openTemplateModal(template?: Template): void {
  templateEditingId.value = template?.id ?? null
  templateName.value = template?.name ?? ''
  templateRows.value =
    template?.fields.map((field) => ({
      key: field.key,
      label: field.label ?? '',
      type: field.type,
      optionsText: (field.options ?? []).join(', '),
      max: field.max ?? 5
    })) ?? []
  if (templateRows.value.length === 0) templateRows.value = [newFieldRow()]
  mergeTargetId.value = ''
  templateModalOpen.value = true
}

function addFieldRow(): void {
  templateRows.value = [...templateRows.value, newFieldRow()]
}

function removeFieldRow(index: number): void {
  templateRows.value = templateRows.value.filter((_, i) => i !== index)
}

function fieldPayload(): TemplateFieldPayload[] {
  return templateRows.value
    .filter((row) => row.key.trim())
    .map((row) => ({
      key: row.key.trim(),
      type: row.type,
      label: row.label.trim() || undefined,
      options:
        row.type === 'select'
          ? row.optionsText
              .split(',')
              .map((option) => option.trim())
              .filter(Boolean)
          : undefined,
      max: row.type === 'rating' ? Number(row.max) || 5 : undefined
    }))
}

async function saveTemplate(): Promise<void> {
  const name = templateName.value.trim()
  if (!name) {
    error.value = '模板要有名字'
    return
  }
  const fields = fieldPayload()
  const editingId = templateEditingId.value
  let newId: string | null = null

  await run(async () => {
    if (editingId) {
      await window.bridge.updateTemplate({ templateId: editingId, name, fields })
    } else {
      const created = await window.bridge.createTemplate({ name, fields })
      newId = created.id
    }
    templateModalOpen.value = false
    await loadTemplates()
  })

  // 等模板列表刷新完再选：此时 <select> 里已经有这个 option，v-model 才能同步上
  if (newId) draftTemplateId.value = newId
  if (newId || editingId) onTemplateChange()
}

async function deleteTemplate(): Promise<void> {
  const id = templateEditingId.value
  if (!id) return
  if (!window.confirm('删除这个模板？用过的条目不会丢数据，只是不再显示字段表。')) return
  await run(async () => {
    await window.bridge.removeTemplate(id)
    if (draftTemplateId.value === id) draftTemplateId.value = ''
    templateModalOpen.value = false
    await loadTemplates()
  })
}

async function mergeTemplate(): Promise<void> {
  const fromId = templateEditingId.value
  const toId = mergeTargetId.value
  if (!fromId || !toId || fromId === toId) return
  if (!window.confirm('合并后：旧模板独有的字段会追加到目标模板，历史条目自动指向目标模板。继续？')) return
  await run(async () => {
    await window.bridge.mergeTemplates({ fromId, toId })
    templateModalOpen.value = false
    await loadTemplates()
    await loadEntries()
  })
  if (draftTemplateId.value === fromId) {
    draftTemplateId.value = toId
    onTemplateChange()
  }
}

// ── 条目编辑 / 删除（S4 补 S3 遗留）────────────────────
function editEntry(entry: Entry): void {
  editingEntryId.value = entry.id
  draft.title = entry.title
  draft.bodyMd = entry.bodyMd
  draft.security = entry.security
  draft.roleIds = [...entry.roleIds]
  draftTemplateId.value = entry.templateId ?? ''
  draftFields.value = { ...entry.fields }
  savedEntry.value = entry
  savedAttachments.value = []
  selectedEntry.value = null
  preview.value = false
}

function cancelEdit(): void {
  editingEntryId.value = null
  draft.title = ''
  draft.bodyMd = ''
  draft.roleIds = []
  draftFields.value = {}
  draftTemplateId.value = ''
  savedEntry.value = null
  savedAttachments.value = []
  lastAttachmentPath.value = ''
}

async function deleteEntry(): Promise<void> {
  const id = editingEntryId.value
  if (!id) return
  if (!window.confirm('删除这条条目？（软删除，附件文件保留在磁盘上）')) return
  await run(async () => {
    await window.bridge.removeEntry(id)
    cancelEdit()
    await loadEntries()
    await loadSide()
  })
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
      savedEntry.value = await window.bridge.updateEntry({ entryId: editingEntryId.value, ...base })
      await loadEntries()
      await loadSide()
      return
    }

    const entry = await window.bridge.createEntry({ primaryBranchId: activeBranchId.value, ...base })
    savedEntry.value = entry
    savedAttachments.value = []
    lastAttachmentPath.value = ''
    await loadEntries()

    draft.title = ''
    draft.bodyMd = ''
    draft.roleIds = []
    draftFields.value = {}
    preview.value = false
  })
}

function onDrop(event: DragEvent): void {
  addFiles(event.dataTransfer?.files ?? null)
}

onMounted(async () => {
  await run(async () => {
    info.value = await window.bridge.getAppInfo()
    await loadRoles()
    await loadTemplates()
    if (activeBranchId.value) {
      await loadEntries()
      await loadSide()
    }
  })
})
</script>

<template>
  <main class="app">
    <header class="topbar">
      <div class="brand">
        <span class="stage">{{ info?.stage ?? 'S2 · 分支树' }}</span>
        <h1>{{ APP_NAME }}</h1>
      </div>
      <div class="top-meta">
        <span class="chip">{{ activeBranch ? activeBranch.name : '未选分支' }} · {{ entries.length }} 条</span>
        <span class="db" :title="info?.databasePath ?? '数据库位置未知'">
          真源库 · {{ info?.databasePath ? '已连接' : '未连接' }}
        </span>
      </div>
    </header>

    <div class="layout">
      <aside class="rail">
        <section class="panel">
          <h2>角色</h2>
          <ul class="list">
            <li v-for="role in roles" :key="role.id">
              <button
                class="row"
                :class="{ active: role.id === activeRoleId }"
                type="button"
                @click="selectRole(role.id)"
              >
                <span class="dot" />
                <span>{{ role.name }}</span>
              </button>
            </li>
            <li v-if="!roles.length" class="empty">还没有角色，先在下面建一个</li>
          </ul>
          <form class="add" @submit.prevent="createRole">
            <input v-model="newRoleName" placeholder="新角色，比如 gamer" maxlength="40" />
            <button type="submit" :disabled="!newRoleName.trim() || busy">+</button>
          </form>
        </section>

        <section class="panel grow">
          <h2>分支 <span class="hint">拖拽移动</span></h2>
          <ul class="list">
            <li v-for="node in branchTree" :key="node.branch.id">
              <div
                class="row branch"
                :class="{
                  active: node.branch.id === activeBranchId,
                  target: dropTargetId === node.branch.id,
                  dragging: draggedBranchId === node.branch.id
                }"
                :style="{ paddingLeft: `${10 + node.depth * 14}px` }"
                draggable="true"
                @dragstart="onDragStart(node.branch.id, $event)"
                @dragend="draggedBranchId = ''"
                @dragover.prevent="dropTargetId = node.branch.id"
                @dragleave="dropTargetId = null"
                @drop.prevent.stop="dropOn(node.branch.id)"
                @click="selectBranch(node.branch.id)"
              >
                <span class="bullet">{{ node.depth === 0 ? '◆' : '└' }}</span>
                <input
                  v-if="editingBranchId === node.branch.id"
                  v-model="editingName"
                  class="rename"
                  maxlength="60"
                  @click.stop
                  @keydown.enter.prevent="commitRename"
                  @keydown.esc.prevent="editingBranchId = ''"
                  @blur="commitRename"
                />
                <span v-else class="name">{{ node.branch.name }}</span>
                <em v-if="node.branch.security !== 'public'" class="tag">
                  {{ SECURITY_LABEL[node.branch.security] }}
                </em>
                <span class="tools">
                  <button type="button" title="重命名" @click.stop="startRename(node.branch)">✎</button>
                  <button type="button" title="删除" @click.stop="deleteBranch(node.branch)">✕</button>
                </span>
                <span class="weight-bar">
                  <span
                    :style="{ width: weightPercent(node.branch.id) }"
                    :title="`热度 ${Math.round((branchWeights[node.branch.id] ?? 0) * 100)}%`"
                  />
                </span>
              </div>
            </li>
            <li v-if="!branchTree.length" class="empty">
              {{ activeRole ? '这个角色还没有分支' : '先选一个角色' }}
            </li>
          </ul>

          <div
            class="root-drop"
            :class="{ target: dropTargetId === '' }"
            @dragover.prevent="dropTargetId = ''"
            @dragleave="dropTargetId = null"
            @drop.prevent.stop="dropOn(null)"
          >
            拖到这里 = 移到顶层
          </div>

          <form class="add-stack" @submit.prevent="createBranch">
            <select v-model="newBranchParent" :disabled="!activeRoleId">
              <option value="">建在根上</option>
              <option v-for="node in branchTree" :key="node.branch.id" :value="node.branch.id">
                建在「{{ node.branch.name }}」下
              </option>
            </select>
            <div class="add">
              <input v-model="newBranchName" placeholder="新分支名" maxlength="60" />
              <button type="submit" :disabled="!newBranchName.trim() || !activeRoleId || busy">+</button>
            </div>
          </form>
        </section>

        <section class="panel">
          <h2>模板 <span class="hint">字段表</span></h2>
          <ul class="list">
            <li v-for="template in templates" :key="template.id">
              <button
                class="row"
                :class="{ active: template.id === draftTemplateId }"
                type="button"
                @click="draftTemplateId = template.id; onTemplateChange()"
              >
                <span class="dot" />
                <span class="name">{{ template.name }}</span>
                <em class="tag">{{ template.fields.length }} 字段</em>
                <span class="tools">
                  <button type="button" title="编辑字段" @click.stop="openTemplateModal(template)">✎</button>
                </span>
              </button>
            </li>
            <li v-if="!templates.length" class="empty">还没有模板</li>
          </ul>
          <button type="button" class="pick wide" @click="openTemplateModal()">+ 新建模板</button>
        </section>
      </aside>

      <section class="workspace">
        <article class="panel editor">
          <h2>
            {{ editingEntryId ? '编辑条目' : '新条目' }}
            <span class="hint">{{ activeBranch ? `归入「${activeBranch.name}」` : '先选一个分支' }}</span>
          </h2>

          <input v-model="draft.title" class="title-input" placeholder="标题" maxlength="200" />

          <div class="editor-toolbar">
            <div class="tabs">
              <button type="button" :class="{ active: !preview }" @click="preview = false">编辑</button>
              <button type="button" :class="{ active: preview }" @click="preview = true">预览</button>
            </div>
            <label class="field">
              <span>模板</span>
              <select v-model="draftTemplateId" @change="onTemplateChange">
                <option value="">无</option>
                <option v-for="template in templates" :key="template.id" :value="template.id">
                  {{ template.name }}
                </option>
              </select>
            </label>
            <label class="field">
              <span>密级</span>
              <select v-model="draft.security">
                <option v-for="level in SECURITY_LEVELS" :key="level" :value="level">
                  {{ SECURITY_LABEL[level] }}
                </option>
              </select>
            </label>
          </div>

          <textarea
            v-if="!preview"
            v-model="draft.bodyMd"
            class="body-input"
            placeholder="正文（Markdown）：写了什么、当时什么感觉、为什么重要"
          />
          <div v-else class="preview" v-html="rendered" />

          <div v-if="activeTemplate" class="fields">
            <span class="legend">字段 · {{ activeTemplate.name }}</span>
            <FieldTable
              :fields="activeTemplate.fields"
              :model="draftFields"
              @update="(key, value) => (draftFields[key] = value)"
            />
          </div>

          <div class="roles-pick">
            <span class="legend">同时属于</span>
            <label v-for="role in roles" :key="role.id" class="check">
              <input v-model="draft.roleIds" type="checkbox" :value="role.id" />
              <span>{{ role.name }}</span>
            </label>
            <span v-if="!roles.length" class="dim">还没角色</span>
          </div>

          <div class="actions">
            <button class="primary" type="button" :disabled="!canSave || busy" @click="saveEntry">
              {{ busy ? '保存中…' : editingEntryId ? '保存修改' : '保存条目' }}
            </button>
            <button v-if="editingEntryId" class="pick" type="button" @click="cancelEdit">取消编辑</button>
            <button v-if="editingEntryId" class="pick danger" type="button" @click="deleteEntry">删除条目</button>
            <span v-if="savedEntry && !editingEntryId" class="saved">已存：{{ savedEntry.title }}</span>
            <span v-else-if="!editingEntryId" class="dim">正文可以空，标题和分支必填</span>
          </div>
        </article>

        <div class="side">
          <article class="panel">
            <h2>附件 <span class="hint">按 sha256 内容寻址</span></h2>
            <div class="drop" :class="{ ready: !!savedEntry }" @dragover.prevent @drop.prevent="onDrop">
              <p v-if="!savedEntry">先保存条目，再往这里拖文件</p>
              <p v-else>把文件拖进来，或点这里选</p>
              <input
                ref="fileInput"
                type="file"
                multiple
                hidden
                @change="addFiles(($event.target as HTMLInputElement).files)"
              />
              <button v-if="savedEntry" type="button" class="pick" @click="openPicker">选择文件</button>
            </div>
            <ul v-if="pendingFiles.length" class="files">
              <li v-for="(file, index) in pendingFiles" :key="`${file.name}-${index}`">
                <span>{{ file.name }}</span>
                <span class="dim">{{ formatSize(file.size) }}</span>
              </li>
            </ul>
            <ul v-if="savedAttachments.length" class="files ok">
              <li v-for="attachment in savedAttachments" :key="attachment.id">
                <span>✓ {{ attachment.filename }}</span>
                <span class="dim">{{ attachment.sha256.slice(0, 10) }}</span>
              </li>
            </ul>
            <p v-if="lastAttachmentPath" class="path">{{ lastAttachmentPath }}</p>
          </article>

          <article v-if="selectedEntry" class="panel grow">
            <h2>
              旁支引用
              <span class="hint">{{ selectedEntry.title }}</span>
              <button type="button" class="link" @click="backToList">返回列表</button>
            </h2>

            <ul class="refs">
              <li v-for="ref in refs" :key="ref.id">
                <span class="ref-branch">{{ ref.branchName }}</span>
                <input
                  class="weight-input"
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  :value="ref.weightManual ?? ''"
                  :placeholder="ref.autoWeight.toFixed(2)"
                  :title="`自动值 ${ref.autoWeight.toFixed(2)}；填 0–1 覆盖，清空回到自动`"
                  @change="changeRefWeight(ref, $event)"
                />
                <span class="dim">{{ ref.weight.toFixed(2) }}{{ ref.weightManual !== null ? ' · 手填' : ' · 自动' }}</span>
                <button type="button" class="link" @click="removeRefById(ref.id)">移除</button>
                <p v-if="ref.note" class="note">{{ ref.note }}</p>
              </li>
              <li v-if="!refs.length" class="empty">还没挂到别的分支</li>
            </ul>

            <div class="add-ref">
              <select v-model="refBranchId">
                <option value="">挂到哪个分支…</option>
                <option
                  v-for="node in branchTree"
                  :key="node.branch.id"
                  :value="node.branch.id"
                  :disabled="node.branch.id === selectedEntry.primaryBranchId"
                >
                  {{ node.branch.name }}
                </option>
              </select>
              <input v-model="refNote" placeholder="为什么挂这里（可选）" maxlength="200" />
              <button type="button" class="primary small" :disabled="!refBranchId || busy" @click="addRef">
                挂上
              </button>
            </div>
          </article>

          <article v-else class="panel grow">
            <h2>本分支条目</h2>
            <ul class="entries">
              <li v-for="entry in entries" :key="entry.id">
                <div class="entry-main" @click="selectEntry(entry)">
                  <span class="entry-title">{{ entry.title }}</span>
                  <span class="entry-meta">
                    {{ formatTime(entry.createdAt) }} · {{ SECURITY_LABEL[entry.security] }}
                  </span>
                </div>
                <button class="link" type="button" @click.stop="editEntry(entry)">编辑</button>
              </li>
              <li v-if="!entries.length" class="empty">这个分支还是空的</li>
            </ul>

            <button v-if="sideEntries.length" type="button" class="toggle" @click="showSide = !showSide">
              {{ showSide ? '收起旁支' : `展开旁支（${sideEntries.length}）` }}
            </button>
            <ul v-if="showSide" class="entries side">
              <li v-for="item in sideEntries" :key="item.refId">
                <div class="entry-main" @click="selectEntry(item.entry)">
                  <span class="entry-title">↳ {{ item.entry.title }}</span>
                  <span class="entry-meta">旁支 · 权重 {{ item.weight.toFixed(2) }}</span>
                </div>
                <button class="link" type="button" @click.stop="editEntry(item.entry)">编辑</button>
              </li>
            </ul>
          </article>
        </div>
      </section>
    </div>

    <p v-if="error" class="error" @click="error = null">{{ error }}</p>

    <div v-if="templateModalOpen" class="overlay" @click.self="templateModalOpen = false">
      <section class="modal">
        <h2>
          模板
          <span class="hint">{{ templateEditingId ? '编辑字段' : '新建' }}</span>
        </h2>

        <input v-model="templateName" class="modal-title" placeholder="模板名，比如 抽卡记录" maxlength="60" />

        <div class="field-rows">
          <div v-for="(row, index) in templateRows" :key="index" class="field-row">
            <input v-model="row.key" class="k" placeholder="key（英文）" maxlength="40" />
            <input v-model="row.label" class="lab" placeholder="显示名（可选）" maxlength="40" />
            <select v-model="row.type" class="ty">
              <option v-for="(label, type) in TEMPLATE_FIELD_LABEL" :key="type" :value="type">
                {{ label }}
              </option>
            </select>
            <input
              v-if="row.type === 'select'"
              v-model="row.optionsText"
              class="opt"
              placeholder="选项，逗号分隔"
            />
            <input
              v-if="row.type === 'rating'"
              v-model.number="row.max"
              class="opt"
              type="number"
              min="2"
              max="10"
            />
            <button type="button" class="link" @click="removeFieldRow(index)">✕</button>
          </div>
          <p v-if="!templateRows.length" class="empty">还没有字段</p>
        </div>

        <button type="button" class="pick" @click="addFieldRow">+ 加字段</button>

        <div v-if="templateEditingId && templates.length > 1" class="merge-row">
          <select v-model="mergeTargetId">
            <option value="">合并到…</option>
            <option
              v-for="template in templates.filter((item) => item.id !== templateEditingId)"
              :key="template.id"
              :value="template.id"
            >
              {{ template.name }}
            </option>
          </select>
          <button type="button" class="pick" :disabled="!mergeTargetId" @click="mergeTemplate">合并</button>
        </div>

        <div class="modal-actions">
          <button type="button" class="primary" @click="saveTemplate">保存</button>
          <button v-if="templateEditingId" type="button" class="pick danger" @click="deleteTemplate">
            删除模板
          </button>
          <button type="button" class="pick" @click="templateModalOpen = false">取消</button>
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.app {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 22px;
  border-bottom: 1px solid var(--line);
  background: rgba(20, 23, 28, 0.72);
}

.brand {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

h1 {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.stage {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--accent);
  border: 1px solid rgba(216, 166, 87, 0.35);
  border-radius: 3px;
  padding: 2px 7px;
}

.top-meta {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
  color: var(--muted);
}

.chip {
  font-family: var(--font-mono);
  color: var(--text);
}

.db {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--dim);
  cursor: help;
}

.layout {
  flex: 1;
  display: grid;
  grid-template-columns: 272px minmax(0, 1fr);
  min-height: 0;
}

.rail {
  border-right: 1px solid var(--line);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow: auto;
  min-height: 0;
}

.panel {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
}

.panel.grow {
  flex: 1;
  overflow: auto;
}

h2 {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.hint {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0;
  text-transform: none;
  color: var(--dim);
}

.list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  background: none;
  border: 1px solid transparent;
  border-radius: 5px;
  color: var(--text);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  position: relative;
}

.row:hover {
  background: rgba(255, 255, 255, 0.03);
}

.row.active {
  background: rgba(216, 166, 87, 0.1);
  border-color: rgba(216, 166, 87, 0.32);
}

.row.target {
  border-color: rgba(111, 191, 143, 0.6);
  background: rgba(111, 191, 143, 0.08);
}

.row.dragging {
  opacity: 0.45;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0.65;
  flex: none;
}

.bullet {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--dim);
  flex: none;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rename {
  flex: 1;
  min-width: 0;
  padding: 2px 5px;
  font-size: 13px;
}

.tag {
  margin-left: auto;
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--accent);
}

.tools {
  margin-left: auto;
  display: none;
  gap: 2px;
}

.row:hover .tools {
  display: flex;
}

.tools button,
.link {
  background: none;
  border: none;
  color: var(--dim);
  font-size: 11px;
  cursor: pointer;
  padding: 2px 4px;
  font-family: var(--font-mono);
}

.tools button:hover,
.link:hover {
  color: var(--accent);
}

.weight-bar {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 2px;
  height: 2px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 2px;
  overflow: hidden;
}

.weight-bar span {
  display: block;
  height: 100%;
  background: var(--accent);
  opacity: 0.55;
  transition: width 0.3s ease;
}

.empty {
  color: var(--dim);
  font-size: 12px;
  padding: 4px 2px;
}

.add,
.add-stack {
  display: flex;
  gap: 6px;
}

.add-stack {
  flex-direction: column;
}

.root-drop {
  border: 1px dashed var(--line-strong);
  border-radius: 5px;
  padding: 7px;
  text-align: center;
  font-size: 11px;
  color: var(--dim);
}

.root-drop.target {
  border-color: rgba(111, 191, 143, 0.6);
  color: var(--ok);
}

input,
select,
textarea {
  background: #0f1216;
  border: 1px solid var(--line);
  border-radius: 5px;
  color: var(--text);
  font-size: 13px;
  padding: 7px 9px;
  font-family: inherit;
  outline: none;
}

input:focus,
select:focus,
textarea:focus {
  border-color: rgba(216, 166, 87, 0.45);
}

.add input {
  flex: 1;
  min-width: 0;
}

.add button {
  width: 32px;
  border: 1px solid var(--line-strong);
  border-radius: 5px;
  background: #191d23;
  color: var(--text);
  cursor: pointer;
}

.add button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 14px;
  padding: 16px;
  overflow: auto;
  min-height: 0;
}

.editor {
  gap: 10px;
}

.title-input {
  font-size: 18px;
  font-weight: 600;
  padding: 9px 10px;
}

.editor-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.tabs {
  display: flex;
  border: 1px solid var(--line);
  border-radius: 5px;
  overflow: hidden;
}

.tabs button {
  padding: 5px 12px;
  background: none;
  border: none;
  color: var(--muted);
  font-size: 12px;
  cursor: pointer;
}

.tabs button.active {
  background: rgba(216, 166, 87, 0.12);
  color: var(--accent);
}

.field {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--muted);
}

.body-input {
  min-height: 280px;
  resize: vertical;
  line-height: 1.7;
  font-family: var(--font-mono);
  font-size: 13px;
  user-select: text;
}

.preview {
  min-height: 280px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 5px;
  background: #0f1216;
  user-select: text;
  overflow: auto;
}

.preview :deep(h2),
.preview :deep(h3),
.preview :deep(h4) {
  font-size: 15px;
  margin: 10px 0 4px;
  color: var(--text);
}

.preview :deep(p) {
  margin: 6px 0;
}

.preview :deep(code) {
  font-family: var(--font-mono);
  font-size: 12px;
  background: rgba(255, 255, 255, 0.06);
  padding: 1px 5px;
  border-radius: 3px;
}

.preview :deep(pre) {
  background: rgba(255, 255, 255, 0.04);
  padding: 10px;
  border-radius: 5px;
  overflow: auto;
}

.preview :deep(ul) {
  padding-left: 18px;
  list-style: disc;
}

.preview :deep(a) {
  color: var(--accent);
}

.roles-pick {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--muted);
}

.legend {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--dim);
}

.check {
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}

.actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.primary {
  padding: 8px 18px;
  border: 1px solid rgba(216, 166, 87, 0.5);
  border-radius: 5px;
  background: rgba(216, 166, 87, 0.16);
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
}

.primary.small {
  padding: 5px 12px;
  font-size: 12px;
}

.primary:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.saved {
  font-size: 12px;
  color: var(--ok);
}

.dim {
  color: var(--dim);
  font-size: 12px;
}

.side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
}

.drop {
  border: 1px dashed var(--line-strong);
  border-radius: 6px;
  padding: 16px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--dim);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.drop.ready {
  border-color: rgba(216, 166, 87, 0.4);
  color: var(--muted);
}

.pick {
  font: inherit;
  font-size: 11px;
  padding: 4px 10px;
  border: 1px solid var(--line-strong);
  border-radius: 4px;
  background: #191d23;
  color: var(--text);
  cursor: pointer;
}

.files {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.files li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.files.ok li {
  color: var(--ok);
}

.path {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--dim);
  word-break: break-all;
}

.entries {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.entries li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px dashed var(--line);
}

.entry-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  cursor: pointer;
}

.entries li:hover .entry-title {
  color: var(--accent);
}

.entries li:last-child {
  border-bottom: none;
}

.entries.side {
  margin-top: 8px;
}

.entry-title {
  font-size: 13px;
}

.entry-meta {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--dim);
}

.toggle {
  align-self: flex-start;
  background: none;
  border: 1px dashed var(--line-strong);
  border-radius: 4px;
  color: var(--muted);
  font-size: 11px;
  padding: 4px 9px;
  cursor: pointer;
}

.toggle:hover {
  color: var(--accent);
  border-color: rgba(216, 166, 87, 0.4);
}

.refs {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.refs li {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  border-bottom: 1px dashed var(--line);
  padding-bottom: 8px;
}

.refs li:last-child {
  border-bottom: none;
}

.ref-branch {
  font-size: 13px;
}

.weight-input {
  width: 58px;
  padding: 2px 5px;
  font-size: 11px;
  text-align: center;
}

.refs .note {
  flex-basis: 100%;
  font-size: 12px;
  color: var(--muted);
}

.add-ref {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.add-ref .primary {
  align-self: flex-start;
}

.error {
  margin: 0;
  padding: 9px 22px;
  background: rgba(214, 96, 96, 0.14);
  border-top: 1px solid rgba(214, 96, 96, 0.4);
  color: #f0b3b3;
  font-size: 12px;
  cursor: pointer;
}

.fields {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pick.wide {
  width: 100%;
  padding: 6px 10px;
}

.pick.danger {
  color: #e08585;
  border-color: rgba(214, 96, 96, 0.4);
}

.overlay {
  position: fixed;
  inset: 0;
  background: rgba(6, 8, 10, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 20;
}

.modal {
  width: min(760px, 92vw);
  max-height: 86vh;
  overflow: auto;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.modal-title {
  font-size: 16px;
  font-weight: 600;
  padding: 8px 10px;
}

.field-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-row {
  display: grid;
  grid-template-columns: 130px 130px 96px minmax(0, 1fr) 24px;
  gap: 6px;
  align-items: center;
}

.field-row .opt {
  grid-column: 4;
}

.merge-row {
  display: flex;
  gap: 6px;
  align-items: center;
  border-top: 1px dashed var(--line);
  padding-top: 12px;
}

.merge-row select {
  flex: 1;
}

.modal-actions {
  display: flex;
  gap: 8px;
  border-top: 1px dashed var(--line);
  padding-top: 12px;
}
</style>
