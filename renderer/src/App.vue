<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { APP_NAME, type AppInfo } from '@shared/app-info'
import {
  SECURITY_LEVELS,
  type Attachment,
  type Branch,
  type Entry,
  type Role,
  type SecurityLevel
} from '@shared/domain'
import { renderMarkdown } from './lib/markdown'

const SECURITY_LABEL: Record<SecurityLevel, string> = {
  public: '公开',
  shared: '可展示',
  encrypted: '加密',
  strict: '严密'
}

const info = ref<AppInfo | null>(null)
const roles = ref<Role[]>([])
const branches = ref<Branch[]>([])
const entries = ref<Entry[]>([])
const activeRoleId = ref('')
const activeBranchId = ref('')
const error = ref<string | null>(null)
const busy = ref(false)

const newRoleName = ref('')
const newBranchName = ref('')
const newBranchParent = ref('')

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
    return
  }
  branches.value = await window.bridge.listBranches(activeRoleId.value)
  if (!branches.value.some((branch) => branch.id === activeBranchId.value)) {
    activeBranchId.value = branches.value[0]?.id ?? ''
  }
  newBranchParent.value = ''
  await loadEntries()
}

async function loadEntries(): Promise<void> {
  entries.value = activeBranchId.value ? await window.bridge.listEntries(activeBranchId.value) : []
}

async function selectRole(roleId: string): Promise<void> {
  activeRoleId.value = roleId
  activeBranchId.value = ''
  await run(loadBranches)
}

async function selectBranch(branchId: string): Promise<void> {
  activeBranchId.value = branchId
  await run(async () => {
    await loadEntries()
    await window.bridge.touchVisit('branch', branchId)
  })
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
  })
}

function addFiles(files: FileList | null): void {
  if (!files || files.length === 0) return
  if (!savedEntry.value) {
    error.value = '先把条目保存下来，附件才有地方挂'
    return
  }
  pendingFiles.value = [...pendingFiles.value, ...Array.from(files)]
  void flushPending()
}

/** 条目已存在时，文件一进来就上传；上传完再刷新附件列表 */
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

async function saveEntry(): Promise<void> {
  if (!canSave.value) return
  await run(async () => {
    // 注意：Vue 的 reactive 数组是 Proxy，直接丢给 contextBridge 会报
    // "An object could not be cloned."，所以这里显式拷成普通数组/原始值
    const entry = await window.bridge.createEntry({
      primaryBranchId: activeBranchId.value,
      title: draft.title.trim(),
      bodyMd: draft.bodyMd,
      security: draft.security,
      roleIds: [...draft.roleIds]
    })
    savedEntry.value = entry
    savedAttachments.value = []
    lastAttachmentPath.value = ''
    await loadEntries()

    draft.title = ''
    draft.bodyMd = ''
    draft.roleIds = []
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
    if (activeBranchId.value) await loadEntries()
  })
})
</script>

<template>
  <main class="app">
    <header class="topbar">
      <div class="brand">
        <span class="stage">{{ info?.stage ?? 'S3 · 条目录入' }}</span>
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
          <h2>分支</h2>
          <ul class="list">
            <li v-for="node in branchTree" :key="node.branch.id">
              <button
                class="row"
                :class="{ active: node.branch.id === activeBranchId }"
                type="button"
                :style="{ paddingLeft: `${10 + node.depth * 14}px` }"
                @click="selectBranch(node.branch.id)"
              >
                <span class="bullet">{{ node.depth === 0 ? '◆' : '└' }}</span>
                <span>{{ node.branch.name }}</span>
                <em v-if="node.branch.security !== 'public'" class="tag">
                  {{ SECURITY_LABEL[node.branch.security] }}
                </em>
              </button>
            </li>
            <li v-if="!branchTree.length" class="empty">
              {{ activeRole ? '这个角色还没有分支' : '先选一个角色' }}
            </li>
          </ul>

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
      </aside>

      <section class="workspace">
        <article class="panel editor">
          <h2>
            新条目
            <span class="hint">{{ activeBranch ? `归入「${activeBranch.name}」` : '先选一个分支' }}</span>
          </h2>

          <input v-model="draft.title" class="title-input" placeholder="标题" maxlength="200" />

          <div class="editor-toolbar">
            <div class="tabs">
              <button type="button" :class="{ active: !preview }" @click="preview = false">编辑</button>
              <button type="button" :class="{ active: preview }" @click="preview = true">预览</button>
            </div>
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
              {{ busy ? '保存中…' : '保存条目' }}
            </button>
            <span v-if="savedEntry" class="saved">已存：{{ savedEntry.title }}</span>
            <span v-else class="dim">正文可以空，标题和分支必填</span>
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

          <article class="panel grow">
            <h2>本分支最近条目</h2>
            <ul class="entries">
              <li v-for="entry in entries" :key="entry.id">
                <span class="entry-title">{{ entry.title }}</span>
                <span class="entry-meta">
                  {{ formatTime(entry.createdAt) }} · {{ SECURITY_LABEL[entry.security] }}
                </span>
              </li>
              <li v-if="!entries.length" class="empty">这个分支还是空的</li>
            </ul>
          </article>
        </div>
      </section>
    </div>

    <p v-if="error" class="error" @click="error = null">{{ error }}</p>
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
  grid-template-columns: 264px minmax(0, 1fr);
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
}

.row:hover {
  background: rgba(255, 255, 255, 0.03);
}

.row.active {
  background: rgba(216, 166, 87, 0.1);
  border-color: rgba(216, 166, 87, 0.32);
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

.tag {
  margin-left: auto;
  font-style: normal;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--accent);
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
  grid-template-columns: minmax(0, 1fr) 320px;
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
  min-height: 300px;
  resize: vertical;
  line-height: 1.7;
  font-family: var(--font-mono);
  font-size: 13px;
  user-select: text;
}

.preview {
  min-height: 300px;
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
  flex-direction: column;
  gap: 2px;
  padding-bottom: 8px;
  border-bottom: 1px dashed var(--line);
}

.entries li:last-child {
  border-bottom: none;
}

.entry-title {
  font-size: 13px;
}

.entry-meta {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--dim);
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
</style>
