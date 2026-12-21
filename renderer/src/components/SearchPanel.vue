<script setup lang="ts">
import type { Role } from '@shared/domain'
/**
 * 搜索面板（S11 关键词、S24 本地语义、S26 独立问答）。
 *
 * ## 关键：结果不完整必须显眼
 *
 * 加密分支锁定时不参与检索。如果只显示「找到 N 条」，
 * 用户会以为库里真的只有这些——可能因此重复录入、或以为数据丢了。
 * 所以 `complete === false` 时，顶部有一条醒目的黄条，
 * 说清「有内容没搜到」以及「解锁后重试」。
 *
 * ## 但黄条里不许出现「N 个分支」（D51）
 *
 * 跳过的分支数、条目数都能反推加密分支的规模。所以这里只看 `complete`
 * 布尔：「一个分支没搜」和「十个分支没搜」显示同一句话。
 *
 * ## 两种模式必须一眼分得清（S24）
 *
 * 关键词 = 字面子串；语义 = 本地嵌入模型的相似度。结果行带来源 badge，
 * 语义命中另给相似度；切模式会清掉旧结果和旧报错，避免把上一模式的
 * 命中当成这一模式的结果。字段筛选只属于关键词模式，切走时不丢。
 */
import { computed, ref } from 'vue'
import QaPanel from './QaPanel.vue'
import type { SearchFieldFilterPayload, SearchHitView, SearchMode } from '@shared/ipc'
import SelectField, { type SelectOption } from './SelectField.vue'

/** 字段筛选的比较方式（自绘下拉的选项） */
const OP_OPTIONS: SelectOption[] = [
  { value: 'eq', label: '=' },
  { value: 'contains', label: '包含' },
  { value: 'gt', label: '>' },
  { value: 'gte', label: '≥' },
  { value: 'lt', label: '<' },
  { value: 'lte', label: '≤' }
]

defineProps<{ activeRole: Role | null; vaultLocked: boolean }>()
const emit = defineEmits<{
  (event: 'open-palette'): void
  (event: 'open-entry', entryId: string, branchId: string): void
}>()

/** S24：keyword = S11 旧行为（默认）；semantic = 本地嵌入相似度 */
type PanelMode = SearchMode | 'qa'
const mode = ref<PanelMode>('keyword')
const query = ref('')
const running = ref(false)
const error = ref<string | null>(null)
const errorHint = ref<string | null>(null)

const filters = ref<SearchFieldFilterPayload[]>([])
const draft = ref<{ key: string; op: SearchFieldFilterPayload['op']; value: string }>({
  key: '',
  op: 'eq',
  value: ''
})

const result = ref<{
  hits: SearchHitView[]
  scanned: number
  complete: boolean
  message: string
  /** 产生这份结果的模式：模板按它而非当前 mode 渲染，避免错配 */
  mode: SearchMode
} | null>(null)

/** 语义必须有查询文本；关键词沿用「有 query 或 filters」 */
const canSearch = computed(() =>
  mode.value === 'semantic'
    ? query.value.trim().length > 0
    : query.value.trim().length > 0 || filters.value.length > 0
)

const statsText = computed(() => {
  const r = result.value
  if (!r) return ''
  return `${r.mode === 'semantic' ? '比较了' : '搜索了'} ${r.scanned} 条`
})

/** 数值型算子需要把输入转成数字，否则 gt/lt 永远不成立 */
const numericOps = ['gt', 'lt', 'gte', 'lte'] as const

function setMode(next: PanelMode): void {
  if (mode.value === next) return
  mode.value = next
  /* 旧模式的报错/结果不能留到新模式里；filters 状态刻意保留 */
  error.value = null
  errorHint.value = null
  result.value = null
}

function addFilter(): void {
  const key = draft.value.key.trim()
  if (!key) {
    error.value = '请填写字段名（模板里的 key，比如 pulls）。'
    errorHint.value = null
    return
  }
  if (!draft.value.value.trim()) {
    error.value = '请填写要比较的值。'
    errorHint.value = null
    return
  }

  let value: string | number | boolean = draft.value.value.trim()
  if ((numericOps as readonly string[]).includes(draft.value.op)) {
    const num = Number(value)
    if (Number.isNaN(num)) {
      error.value = `「${draft.value.op}」只能用于数字，请填一个数字。`
      errorHint.value = null
      return
    }
    value = num
  } else if (value === 'true' || value === 'false') {
    /* 布尔字段用 eq 比较时转成真正的布尔，避免 "true" 与 true 的歧义 */
    value = value === 'true'
  }

  filters.value.push({ key, op: draft.value.op, value })
  draft.value = { key: '', op: 'eq', value: '' }
  error.value = null
  errorHint.value = null
}

function removeFilter(index: number): void {
  filters.value.splice(index, 1)
}

async function doSearch(): Promise<void> {
  if (running.value || mode.value === 'qa') return
  if (!canSearch.value) {
    error.value = mode.value === 'semantic' ? '请输入要搜索的内容。' : '请输入关键词，或添加一个字段筛选条件。'
    errorHint.value = null
    return
  }
  error.value = null
  errorHint.value = null
  const requestedMode = mode.value
  running.value = true
  try {
    const res = await window.bridge.searchRun({
      query: query.value,
      mode: requestedMode,
      /* D29：Vue 的 reactive 是 Proxy，过不了 IPC 桥。
       * 必须传**普通值**——先深拷贝成 plain object 数组。
       * 字段筛选只属于关键词模式；语义模式不发（主进程也会忽略）。 */
      ...(requestedMode === 'keyword'
        ? { fieldFilters: filters.value.map((f) => ({ ...f })) }
        : {})
    })
    /* 请求期间切了模式（按钮会禁用，这里是兜底）：旧模式的结果直接丢弃 */
    if (mode.value !== requestedMode) return
    if (!res.ok) {
      error.value = res.message
      errorHint.value = res.hint ?? null
      result.value = null
      return
    }
    result.value = {
      hits: res.hits,
      scanned: res.scanned,
      complete: res.complete,
      message: res.message,
      mode: requestedMode
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '搜索失败。'
    errorHint.value = null
    result.value = null
  } finally {
    running.value = false
  }
}

/** 命中位置的可读标签 */
function matchedLabel(matchedIn: string[]): string {
  return matchedIn
    .map((m) => {
      if (m === 'title') return '标题'
      if (m === 'body') return '正文'
      if (m === 'filter') return '筛选'
      if (m === 'semantic') return '语义'
      if (m.startsWith('fields.')) return `字段 ${m.slice(7)}`
      return m
    })
    .join(' · ')
}

/** 语义相似度 0–1 → 整数百分比（无分数时给破折号，不编一个数） */
function scorePercent(score?: number): string {
  return typeof score === 'number' && Number.isFinite(score) ? `${Math.round(score * 100)}%` : '—'
}

</script>

<template>
  <div class="search" data-test="search-panel">
    <!-- 模式切换：分段按钮，radio 语义用 aria-pressed 表达 -->
    <div class="segmented mode-switch" role="group" aria-label="搜索模式" data-test="search-mode">
      <button
        type="button"
        data-test="search-mode-keyword"
        :aria-pressed="mode === 'keyword'"
        :disabled="running"
        @click="setMode('keyword')"
      >关键词</button>
      <button
        type="button"
        data-test="search-mode-semantic"
        :aria-pressed="mode === 'semantic'"
        :disabled="running"
        @click="setMode('semantic')"
      >语义</button>
      <button
        type="button"
        data-test="search-mode-qa"
        :aria-pressed="mode === 'qa'"
        :disabled="running"
        @click="setMode('qa')"
      >问答</button>
    </div>

    <QaPanel v-if="mode === 'qa'" :active-role-id="activeRole?.id ?? ''" :role-name="activeRole?.name" :vault-locked @open-palette="emit('open-palette')" />
    <template v-else>
    <label class="field">
      <span data-test="search-query-label">{{ mode === 'semantic' ? '语义描述' : '关键词（标题 / 正文 / 字段值）' }}</span>
      <input
        v-model="query"
        type="text"
        data-test="search-query"
        :placeholder="mode === 'semantic' ? '用一句话描述你想找的内容…' : '输入关键词…'"
        @keyup.enter="doSearch"
      />
    </label>

    <p v-if="mode === 'semantic'" class="hint" data-test="search-model-note" title="本地模型 bge-small-zh-v1.5">
      首次联网下载约 23 MB，之后离线可用。内容在本机处理，不上传。
    </p>

    <!-- 字段筛选：只属于关键词模式；语义模式隐藏，但 filters 状态保留 -->
    <div v-if="mode === 'keyword'" class="filter-block" data-test="search-filter-block">
      <div class="filter-title">字段筛选（与关键词是“且”的关系）</div>

      <div v-if="filters.length > 0" class="active-filters">
        <span v-for="(f, i) in filters" :key="i" class="chip" data-test="search-filter-chip">
          {{ f.key }} {{ f.op }} {{ f.value }}
          <button type="button" class="chip-x" @click="removeFilter(i)">×</button>
        </span>
      </div>

      <div class="filter-row">
        <input v-model="draft.key" class="key-input" type="text" placeholder="字段 key" />
        <SelectField v-model="draft.op" :options="OP_OPTIONS" class="op-select" ariaLabel="比较方式" />
        <input v-model="draft.value" class="val-input" type="text" placeholder="值" />
        <button type="button" class="btn-ghost add-btn" @click="addFilter">添加</button>
      </div>
      <p class="hint">
        例：字段 <code>pulls</code> 选 <code>&gt;</code> 填 <code>50</code>，
        就会只保留抽数大于 50 的条目。
      </p>
    </div>
    <p v-else-if="filters.length" class="hint" data-test="search-filter-note">已保留的字段筛选仅用于关键词搜索。</p>

    <button type="button" class="btn-primary" data-test="search-submit" :disabled="running || !canSearch" @click="doSearch">
      {{ running ? (mode === 'semantic' ? '正在语义检索…' : '正在搜索…') : '搜索' }}
    </button>

    <div v-if="error" class="error-box" role="alert" data-test="search-error">
      <p class="error">{{ error }}</p>
      <p v-if="errorHint" class="error-hint" data-test="search-error-hint">{{ errorHint }}</p>
    </div>

    <!-- 结果 -->
    <div v-if="result" class="result" data-test="search-result" :data-mode="result.mode">
      <!-- 不完整必须在最顶部，不能藏在列表末尾 -->
      <p v-if="!result.complete" class="warn-box" data-test="search-warn">
        <strong>这份结果不完整。</strong>{{ result.message }}
      </p>
      <p v-else-if="result.mode === 'keyword' || result.hits.length > 0" class="ok-text" data-test="search-result-message">{{ result.message }}</p>

      <p class="stats" data-test="search-stats">{{ statsText }}</p>

      <ul v-if="result.hits.length > 0" class="hits">
        <li v-for="hit in result.hits" :key="hit.entryId + ':' + hit.branchId">
          <button
            type="button"
            class="hit"
            data-test="search-result-hit"
            :data-entry-id="hit.entryId"
            :data-branch-id="hit.branchId"
            :data-match="hit.match"
            @click="emit('open-entry', hit.entryId, hit.branchId)"
          >
            <div class="hit-head">
              <span class="hit-title">{{ hit.title || '（无标题）' }}</span>
              <span class="match-badge" :class="hit.match === 'semantic' ? 'is-semantic' : 'is-keyword'" data-test="search-hit-badge">{{ hit.match === 'semantic' ? '语义' : '关键词' }}</span>
              <span v-if="hit.security !== 'public'" class="hit-badge">{{ hit.security }}</span>
            </div>
            <div class="hit-path">{{ hit.branchPath }}</div>
            <div v-if="hit.snippet" class="hit-snippet">{{ hit.snippet }}</div>
            <div v-if="hit.match === 'semantic'" class="hit-meta" data-test="search-hit-meta" data-match="semantic">相似度 {{ scorePercent(hit.score) }}</div>
            <div v-else class="hit-meta" data-test="search-hit-meta" data-match="keyword">命中：{{ matchedLabel(hit.matchedIn) }}</div>
          </button>
        </li>
      </ul>
      <p v-else class="hint empty" data-test="search-empty">{{ result.mode === 'semantic' ? '没有找到语义相近的条目。' : '没有匹配的条目。' }}</p>
    </div>
    </template>
  </div>
</template>

<style scoped>
.search {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  overflow: auto;
  min-width: 0;
}

/* 分段开关撑满侧栏宽度，等宽分配。 */
.mode-switch {
  display: flex;
  align-self: stretch;
}

.mode-switch > button {
  flex: 1 1 0;
  padding: 5px 9px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field > span {
  font-size: var(--fs-xs);
  letter-spacing: 0.06em;
  color: var(--dim);
}

.field input {
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--text);
  font: inherit;
  font-size: var(--fs-md);
  padding: 7px 9px;
  min-width: 0;
}

.field input:focus {
  outline: none;
  border-color: var(--accent);
}

.filter-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  min-width: 0;
}

.filter-title {
  font-size: var(--fs-xs);
  letter-spacing: 0.06em;
  color: var(--dim);
}

.active-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  font-size: var(--fs-xs);
  font-family: var(--font-mono);
  color: var(--text);
  background: var(--panel-2);
  border: 1px solid var(--line-strong);
  border-radius: 3px;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.chip-x {
  border: none;
  background: none;
  color: var(--muted);
  cursor: pointer;
  padding: 0 2px;
  font-size: var(--fs-sm);
}

.chip-x:hover {
  color: var(--danger);
}

.filter-row {
  display: flex;
  gap: 4px;
  min-width: 0;
}

.filter-row input,
.filter-row select {
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--text);
  font: inherit;
  font-size: var(--fs-sm);
  padding: 4px 6px;
}

.key-input {
  flex: 1;
  min-width: 0;
}

.op-select {
  width: 84px;
  flex: 0 0 auto;
}

.val-input {
  flex: 1;
  min-width: 0;
}

.add-btn {
  padding: 4px 8px;
  font-size: var(--fs-sm);
  flex: 0 0 auto;
}

.hint {
  margin: 0;
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.hint code {
  font-family: var(--font-mono);
  color: var(--text);
}

.result {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  min-width: 0;
}

.warn-box {
  margin: 0;
  padding: 8px 10px;
  font-size: var(--fs-sm);
  line-height: 1.7;
  color: var(--warn);
  border: 1px solid rgba(217, 140, 95, 0.4);
  border-radius: 4px;
  background: rgba(217, 140, 95, 0.07);
}

.ok-text {
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--ok);
}

.stats {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--dim);
}

.hits {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.hit {
  width: 100%;
  text-align: left;
  border: 1px solid var(--line);
  background: var(--panel-2);
  border-radius: 4px;
  padding: 7px 9px;
  color: var(--text);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.hit:hover {
  border-color: var(--accent);
}

.hit-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.hit-title {
  font-size: var(--fs-md);
  font-weight: 600;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* 来源 badge：语义跟强调色走，关键词用中性描边；两者都只吃主题令牌 */
.match-badge {
  flex: 0 0 auto;
  font-size: var(--fs-xs);
  line-height: 1.5;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--line-strong);
  color: var(--muted);
  background: var(--panel);
}

.match-badge.is-semantic {
  color: var(--accent-hover);
  border-color: var(--accent-line);
  background: var(--accent-faint);
}

.hit-badge {
  flex: 0 0 auto;
  font-size: var(--fs-xs);
  color: var(--warn);
  border: 1px solid rgba(217, 140, 95, 0.4);
  border-radius: 3px;
  padding: 0 4px;
}

.hit-path {
  font-size: var(--fs-xs);
  color: var(--muted);
  overflow-wrap: anywhere;
}

.hit-snippet {
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.hit-meta {
  font-size: var(--fs-xs);
  color: var(--muted);
  overflow-wrap: anywhere;
}

.error-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--danger-line);
  border-radius: 4px;
  background: var(--danger-bg);
}

.error {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: 1.6;
  color: var(--danger-fg);
}

.error-hint {
  margin: 0;
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--text);
}
</style>
