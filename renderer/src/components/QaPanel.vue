<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { QaLocateResult, QaSearchResult } from '@shared/qa'
import SelectField, { type SelectOption } from './SelectField.vue'
import { qaMatchLabel } from '../lib/qa-match'
import QaSendPanel from './QaSendPanel.vue'

const props = defineProps<{ activeRoleId: string; roleName?: string; vaultLocked: boolean }>()
const emit = defineEmits<{ (event: 'open-palette'): void }>()
const branches = shallowRef<SelectOption[]>([])
const branch = ref('')
const descendants = ref(false)
const questionInput = ref<HTMLInputElement | null>(null)
const question = ref('')
const semantic = ref(false)
const download = ref<'idle' | 'busy' | 'done' | 'failed'>('idle')
async function downloadModel(): Promise<void> {
  if (download.value === 'busy' || !result.value?.semanticUnavailable) return
  const epoch = requestEpoch
  download.value = 'busy'
  const ok = await window.bridge.qaDownload().catch(() => false)
  if (epoch === requestEpoch) download.value = ok ? 'done' : 'failed'
}
const keyword = ref('')
const query = computed(() => keyword.value.trim() || question.value.trim())
const result = shallowRef<Extract<QaSearchResult, { ok: true }> | null>(null)
const preview = shallowRef<Extract<QaLocateResult, { ok: true }> | null>(null)
const highlight = ref<HTMLElement>()
const submit = ref<HTMLButtonElement>()
const locked = ref(true)
const loading = ref(false)
const working = ref(false)
const error = ref('')
const preparing = ref(false)
const prepareButton = ref<HTMLButtonElement>()

function backToEvidence(): void {
  preparing.value = false
  void nextTick(() => prepareButton.value?.focus())
}

// 角色、锁定与数据变化使整张选区失效。输入变化只作废当前请求。
let scopeEpoch = 0
let requestEpoch = 0
function clearEvidence(): void {
  const hasRequest = working.value || result.value !== null
  requestEpoch++
  download.value = 'idle'
  working.value = false
  preparing.value = false
  result.value = null
  preview.value = null
  error.value = ''
  if (hasRequest) window.bridge.qaClear()
}

function resetInputs(): void {
  question.value = ''
  keyword.value = ''
  clearEvidence()
}

watch(semantic, clearEvidence, { flush: 'sync' })
watch([branch, descendants], resetInputs, { flush: 'sync' })
watch([question, keyword], () => {
  if (working.value || result.value || error.value) clearEvidence()
}, { flush: 'sync' })

async function refresh(invalidated = false): Promise<void> {
  const epoch = ++scopeEpoch
  const hadRequest = !!(result.value || working.value || question.value || keyword.value)
  resetInputs()
  semantic.value = false
  branch.value = ''
  descendants.value = false
  branches.value = []
  loading.value = true
  locked.value = true
  try {
    const status = await window.bridge.vaultStatus()
    if (epoch !== scopeEpoch) return
    locked.value = !status.unlocked
    if (locked.value || !props.activeRoleId) return
    const options = await window.bridge.qaBranches()
    if (epoch !== scopeEpoch) return
    branches.value = options
    if (invalidated && hadRequest) error.value = '笔记库已变化，请重新选择分支并查找。'
  } catch {
    if (epoch === scopeEpoch) error.value = '无法读取问答范围，请重新打开搜索面板。'
  } finally {
    if (epoch === scopeEpoch) loading.value = false
  }
}

const unsubscribe = window.bridge.onQaInvalidated(() => void refresh(true))
watch(() => [props.activeRoleId, props.vaultLocked], () => void refresh(), { immediate: true, flush: 'sync' })
onBeforeUnmount(() => {
  unsubscribe()
  scopeEpoch++
  clearEvidence()
})

async function findEvidence(): Promise<void> {
  if (working.value || loading.value || locked.value || !branch.value || !query.value) return
  clearEvidence()
  const epoch = requestEpoch
  working.value = true
  try {
    const payload = {
      query: query.value, branchIds: [branch.value], includeDescendants: descendants.value
    }
    const response = semantic.value
      ? await window.bridge.qaHybrid(payload, question.value.trim())
      : await window.bridge.qaSearch(payload)
    if (epoch !== requestEpoch) return
    if (response.ok) result.value = response
    else if (response.code === 'INVALID') error.value = '请将检索词缩短至 400 字以内。'
    else await refresh(true)
  } catch {
    if (epoch === requestEpoch) error.value = '查找失败，请检查保险库状态后重试。'
  } finally {
    if (epoch === requestEpoch) working.value = false
  }
}

async function locate(refId: string): Promise<void> {
  if (!result.value || working.value) return
  const epoch = requestEpoch
  working.value = true
  try {
    const response = await window.bridge.qaLocate({ requestId: result.value.requestId, ref: refId })
    if (epoch !== requestEpoch) return
    if (!response.ok) {
      await refresh(true)
      return
    }
    preview.value = response
    await nextTick()
    if (epoch !== requestEpoch) return
    highlight.value?.focus({ preventScroll: true })
    highlight.value?.scrollIntoView({ block: 'center' })
  } catch {
    if (epoch === requestEpoch) await refresh(true)
  } finally {
    if (epoch === requestEpoch) working.value = false
  }
}

function closePreview(): void {
  clearEvidence()
  void nextTick(() => submit.value?.focus())
}
</script>

<template>
  <section class="qa" data-test="qa-panel" aria-label="笔记问答">
    <div v-if="!loading && !locked && !preview && !preparing" class="row role-scope">
      <strong data-test="qa-role">{{ roleName || '未选角色' }}</strong>
      <button type="button" class="btn-ghost" data-test="qa-switch-role" @click="emit('open-palette')">切换角色</button>
    </div>
    <p v-if="loading" role="status" data-test="qa-loading">正在读取分支…</p>
    <p v-else-if="locked && !error" role="status" data-test="qa-locked">问答已暂停，请先在保险库中解锁。</p>
    <article v-else-if="preview" data-test="qa-preview" @keydown.esc.stop="closePreview">
      <div class="row preview-head">
        <span>原文 · 只读</span>
        <button type="button" class="btn-ghost" data-test="qa-close" @click="closePreview">关闭预览</button>
      </div>
      <h4>{{ preview.title || '（无标题）' }}</h4>
      <div class="original">{{ preview.bodyMd.slice(0, preview.start) }}<mark ref="highlight" tabindex="-1" data-test="qa-highlight">{{ preview.bodyMd.slice(preview.start, preview.end) }}</mark>{{ preview.bodyMd.slice(preview.end) }}</div>
    </article>
    <QaSendPanel
      v-else-if="preparing && result"
      :request-id="result.requestId"
      :question="question.trim()"
      :candidates="result.candidates"
      @cancel="backToEvidence"
      @stale="refresh(true)"
    />
    <template v-else-if="branches.length">
      <div class="field">
        <div class="row">
          <span>笔记范围</span>
          <label class="include"><input v-model="descendants" :disabled="!branch" type="checkbox" data-test="qa-descendants" />包含普通子分支</label>
        </div>
        <SelectField v-model="branch" :options="branches" placeholder="选择当前角色的分支" ariaLabel="笔记范围" data-test="qa-branch" />
        <p v-if="!branch" class="note" data-test="qa-scope-hint">先选择笔记范围，再输入问题。</p>
      </div>
      <label class="field">
        问题
        <input ref="questionInput" v-model="question" :disabled="!branch" data-test="qa-question" type="text" autocomplete="off" placeholder="想从笔记里了解什么？" @keydown.enter="!$event.isComposing && findEvidence()" />
      </label>
      <div class="field">
        <label for="qa-keyword">检索关键词（可选）</label>
        <input id="qa-keyword" v-model="keyword" aria-describedby="qa-keyword-help" :disabled="!branch" data-test="qa-query" type="text" autocomplete="off" placeholder="留空时按完整问题查找" @keydown.enter="!$event.isComposing && findEvidence()" />
        <p id="qa-keyword-help" class="note">{{ semantic ? '关键词优先，按问题语义补足。未填问题时用关键词比对。' : '填写后仅按关键词在本机查找。' }}确认后只发送问题和选段。</p>
        <label class="include"><input v-model="semantic" :disabled="!branch" type="checkbox" data-test="qa-semantic" />用本机语义补充依据</label>
      </div>
      <div v-if="working && semantic && !result" class="row" role="status">
        <span>正在本机查找并比对语义…</span>
        <button type="button" class="btn-ghost" data-test="qa-stop" @click="clearEvidence">取消查找</button>
      </div>
      <button v-else ref="submit" class="btn-primary" type="button" data-test="qa-submit" :disabled="!branch || !query || working" @click="findEvidence">
        <span v-if="working" data-test="qa-loading">正在本机查找…</span>
        <span v-else>查找依据</span>
      </button>
      <div v-if="result" aria-live="polite" class="results">
        <div v-if="result.semanticUnavailable" class="field" role="status" data-test="qa-fallback">
          <p v-if="download === 'done'">模型已就绪，请重新查找。</p>
          <template v-else>
            <p>{{ download === 'failed' ? '模型下载失败' : '本机语义暂不可用' }}，本次仅按关键词查找。</p>
            <button type="button" class="btn-ghost" data-test="qa-download" :disabled="download === 'busy'" @click="downloadModel">{{ download === 'busy' ? '正在下载…' : '下载本地模型（约 23 MB）' }}</button>
            <span class="note">仅联网获取模型，不上传笔记。</span>
          </template>
        </div>
        <p v-if="!result.candidates.length" data-test="qa-empty">{{ keyword.trim() ? '没有找到依据。试试更短的关键词，或换个分支。' : '完整问题没有匹配到原文。保留问题，试试在关键词里填笔记中的短语。' }}</p>
        <template v-else>
          <p class="note" data-test="qa-found">本机找到 {{ result.candidates.length }} 条依据。</p>
          <div v-if="!question.trim()" class="field">
            <p class="note">可以直接查看原文。要提问，请补充问题后重新查找。</p>
            <button type="button" class="btn-ghost" data-test="qa-add-question" @click="questionInput?.focus()">补充问题</button>
          </div>
        </template>
        <article v-for="(item, i) in result.candidates" :key="item.ref" data-test="qa-hit">
          <div class="row">
            <h4>[{{ i + 1 }}] {{ item.title || '（无标题）' }}</h4>
            <button type="button" class="btn-ghost" data-test="qa-locate" :disabled="working" :aria-label="'查看原文 ' + (i + 1)" @click="locate(item.ref)">查看原文</button>
          </div>
          <span v-if="item.match" class="note" data-test="qa-match">{{ qaMatchLabel(item.match) }}</span>
          <p data-test="qa-snippet">{{ item.text }}</p>
          <span v-if="item.truncated" class="note" data-test="qa-truncated">长段落已截断</span>
        </article>
        <button
          v-if="result.candidates.length && question.trim()"
          ref="prepareButton"
          type="button"
          class="btn-ghost"
          data-test="qa-prepare"
          :disabled="working"
          @click="preparing = true"
        >选择片段</button>
      </div>
    </template>
    <p v-else-if="!error" role="status">当前角色没有可用于问答的普通分支。</p>
    <p v-if="error" role="alert" data-test="qa-error">{{ error }}</p>
  </section>
</template>

<style scoped>
.qa, .field, .results {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 12px;
}
.qa { font-size: var(--fs-md); overflow-wrap: anywhere; }
.qa :is(h4, p) { margin: 0; line-height: 1.65; }
.field, .note, .row { font-size: var(--fs-xs); color: var(--muted); }
.field { gap: 5px; }
.row, .include { display: flex; align-items: center; gap: 5px; }
.row { justify-content: space-between; flex-wrap: wrap; }
.role-scope { border-bottom: 1px solid var(--line); padding-bottom: 6px; }
.role-scope strong { color: var(--text); font-size: var(--fs-md); }
.row button { flex: none; font-size: var(--fs-sm); }
.preview-head { position: sticky; top: 0; background: var(--panel); padding-bottom: 4px; }
.include { cursor: pointer; }
.include input { margin: 0; }
.field input[type="text"] { min-width: 0; }
.results { margin-top: 2px; }
.results > * { border-top: 1px solid var(--line); padding-top: 10px; }
h4 { font-size: var(--fs-md); color: var(--text); }
.row h4 { flex: 1 1 80px; min-width: 0; }
article p, .original { margin-top: 6px; white-space: pre-wrap; }
.original { line-height: 1.8; }
mark { color: var(--text); background: var(--accent-soft); font-weight: 600; outline: none; }
[role="alert"] { color: var(--warn-fg); }
</style>
