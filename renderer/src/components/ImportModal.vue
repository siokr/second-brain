<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { ImportJob } from '@shared/import'
import { formatDateTime } from '../lib/format'

const props = defineProps<{
  open: boolean
  roleId: string
  branchId: string | null
  branchName: string
  keyConfigured: boolean
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'imported'): void
}>()

const state = reactive({
  running: false,
  error: null as string | null,
  notice: null as string | null
})

const job = ref<ImportJob | null>(null)
const resumeCandidate = ref<ImportJob | null>(null)

const pendingItems = computed(() => job.value?.items.filter((item) => item.status === 'pending') ?? [])
const readyItems = computed(() => job.value?.items.filter((item) => item.status === 'ready') ?? [])
const doneItems = computed(
  () => job.value?.items.filter((item) => item.status === 'imported' || item.status === 'failed') ?? []
)

const selectedReady = computed(() => readyItems.value.filter((item) => item.selected))

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    state.error = null
    state.notice = null
    job.value = null
    resumeCandidate.value = null
    try {
      const current = await window.bridge.currentImportJob()
      if (current && current.items.some((item) => item.status !== 'imported')) {
        resumeCandidate.value = current
      }
    } catch {
      /* 没有历史任务就算了 */
    }
  },
  { immediate: true }
)

const STATUS_LABEL: Record<string, string> = {
  pending: '待处理',
  processing: '提取中',
  ready: '待确认',
  failed: '失败',
  imported: '已入库'
}

async function pickFiles(): Promise<void> {
  state.error = null
  try {
    const paths = await window.bridge.pickImportFiles()
    if (paths.length === 0) return
    job.value = await window.bridge.prepareImport({
      paths,
      roleId: props.roleId,
      branchId: props.branchId
    })
    resumeCandidate.value = null
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err)
  }
}

async function resume(): Promise<void> {
  job.value = resumeCandidate.value
  resumeCandidate.value = null
  await runPending()
}

async function discardResume(): Promise<void> {
  resumeCandidate.value = null
  await window.bridge.clearImportJob()
}

/** 逐条处理：一条一个 IPC，进度可见，中断也不丢状态 */
async function runPending(): Promise<void> {
  const current = job.value
  if (!current) return
  state.running = true
  state.error = null
  try {
    for (const item of [...current.items]) {
      if (item.status !== 'pending') continue
      const next = await window.bridge.processImportItem({ jobId: current.id, itemId: item.id })
      job.value = next
    }
    const failed = job.value?.items.filter((item) => item.status === 'failed') ?? []
    if (failed.length > 0) state.notice = `${failed.length} 个文件没处理成功，看下面每条的原因`
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err)
  } finally {
    state.running = false
  }
}

function toggle(itemId: string): void {
  const current = job.value
  if (!current) return
  const item = current.items.find((candidate) => candidate.id === itemId)
  if (!item) return
  item.selected = !item.selected
}

async function confirm(): Promise<void> {
  const current = job.value
  if (!current) return
  const itemIds = selectedReady.value.map((item) => item.id)
  if (itemIds.length === 0) {
    state.error = '先勾选要入库的条目'
    return
  }
  state.running = true
  state.error = null
  try {
    const result = await window.bridge.confirmImport({ jobId: current.id, itemIds })
    job.value = result.job
    state.notice = `入库 ${result.created} 条${result.failed.length ? `，失败 ${result.failed.length} 条` : ''}`
    emit('imported')
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err)
  } finally {
    state.running = false
  }
}

async function discard(): Promise<void> {
  await window.bridge.clearImportJob()
  job.value = null
  resumeCandidate.value = null
  state.notice = null
  emit('close')
}
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <section class="modal">
      <header class="modal-head">
        <h2>批量导入 <span class="hint">文本走 AI 预归类；图片不解析，直接作附件</span></h2>
        <button type="button" class="x" @click="emit('close')">✕</button>
      </header>

      <p v-if="!keyConfigured" class="hint warn">还没配 API key：设置 → AI。图片导入不需要 key。</p>

      <!-- 1. 选文件 -->
      <div v-if="!job && !resumeCandidate" class="step">
        <p class="hint">支持 txt / md / markdown / json / png / jpg / jpeg，也可以全选一个文件夹里的文件。</p>
        <button type="button" class="btn primary" @click="pickFiles">选择文件…</button>
      </div>

      <!-- 2. 有未完成任务 -->
      <div v-if="!job && resumeCandidate" class="step">
        <p class="hint">
          发现未完成的导入（{{ resumeCandidate.items.length }} 个文件，{{ formatDateTime(resumeCandidate.createdAt) }}），
          其中 {{ resumeCandidate.items.filter((i) => i.status === 'imported').length }} 个已入库。
        </p>
        <div class="row">
          <button type="button" class="btn primary" @click="resume">继续处理</button>
          <button type="button" class="btn" @click="discardResume">放弃这个任务</button>
        </div>
      </div>

      <!-- 3. 任务列表 -->
      <template v-if="job">
        <div class="row">
          <span class="hint">
            共 {{ job.items.length }} 个 · 待处理 {{ pendingItems.length }} · 待确认 {{ readyItems.length }} ·
            已入库 {{ doneItems.filter((i) => i.status === 'imported').length }}
          </span>
          <span class="spacer" />
          <button
            v-if="pendingItems.length"
            type="button"
            class="btn primary"
            :disabled="state.running"
            @click="runPending"
          >
            {{ state.running ? '处理中…' : `开始处理（${pendingItems.length}）` }}
          </button>
          <button
            v-if="readyItems.length"
            type="button"
            class="btn primary"
            :disabled="state.running"
            @click="confirm"
          >
            确认入库（{{ selectedReady.length }}）
          </button>
          <button type="button" class="btn" :disabled="state.running" @click="discard">放弃任务</button>
        </div>

        <ul class="items">
          <li v-for="item in job.items" :key="item.id" class="item" :class="item.status">
            <input
              v-if="item.status === 'ready'"
              type="checkbox"
              :checked="item.selected"
              @change="toggle(item.id)"
            />
            <span v-else class="gap" />
            <span class="kind" :class="item.kind">{{ item.kind === 'image' ? '图' : '文' }}</span>
            <span class="name" :title="item.path">{{ item.name }}</span>
            <span class="meta">
              <template v-if="item.draft">
                {{ item.draft.title }}
                <em v-if="item.draft.newBranchName">· 新分支 {{ item.draft.newBranchName }}</em>
              </template>
              <em v-else-if="item.error" class="err">{{ item.error }}</em>
            </span>
            <span class="status" :class="item.status">{{ STATUS_LABEL[item.status] }}</span>
          </li>
        </ul>
      </template>

      <p v-if="state.notice" class="notice">{{ state.notice }}</p>
      <p v-if="state.error" class="error">{{ state.error }}</p>
    </section>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(6, 8, 10, 0.66);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 30;
}

.modal {
  width: min(760px, 94vw);
  max-height: 88vh;
  overflow: auto;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.modal-head h2 {
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  font-weight: 600;
}

.hint {
  font-size: 10px;
  color: var(--dim);
  letter-spacing: 0;
  text-transform: none;
  font-weight: 400;
}

.hint.warn {
  color: var(--warn);
}

.step {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 0;
}

.row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.spacer {
  flex: 1;
}

.items {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 46vh;
  overflow: auto;
  border-top: 1px dashed var(--line);
  padding-top: 8px;
}

.item {
  display: grid;
  grid-template-columns: 16px 20px minmax(0, 170px) minmax(0, 1fr) 56px;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--muted);
  padding: 4px 2px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.03);
}

.item.failed {
  color: #e08585;
}

.gap {
  width: 16px;
}

.kind {
  font-size: 9px;
  text-align: center;
  border: 1px solid var(--line-strong);
  border-radius: 2px;
  color: var(--dim);
}

.kind.image {
  color: var(--accent);
  border-color: rgba(216, 166, 87, 0.4);
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
}

.meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta em {
  font-style: normal;
  color: var(--dim);
}

.meta em.err {
  color: #e08585;
}

.status {
  font-family: var(--font-mono);
  font-size: 9px;
  text-align: right;
  color: var(--dim);
}

.status.ready {
  color: var(--accent);
}

.status.imported {
  color: var(--ok);
}

.status.failed {
  color: #e08585;
}

.btn {
  font-size: 11px;
  padding: 4px 12px;
  border-radius: 3px;
  border: 1px solid var(--line-strong);
  color: var(--muted);
}

.btn.primary {
  background: rgba(216, 166, 87, 0.14);
  border-color: rgba(216, 166, 87, 0.5);
  color: var(--accent);
}

.btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.x {
  color: var(--dim);
  font-size: 11px;
}

.notice {
  margin: 0;
  font-size: 11px;
  color: var(--ok);
}

.error {
  margin: 0;
  font-size: 11px;
  color: #f0b3b3;
}
</style>
