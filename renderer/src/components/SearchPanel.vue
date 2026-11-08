<script setup lang="ts">
/**
 * 搜索面板（S11）。
 *
 * ## 关键：结果不完整必须显眼
 *
 * 加密分支锁定时不参与检索。如果只显示「找到 N 条」，
 * 用户会以为库里真的只有这些——可能因此重复录入、或以为数据丢了。
 * 所以 `complete === false` 时，顶部有一条醒目的黄条，
 * 说清「N 个加密分支没搜」以及「解锁后重试」。
 *
 * 这是 S9（导出）和 S10（备份）同一条原则的第三次应用：
 * 宁可显得不完整，也不要让用户以为完整。
 */
import { computed, onMounted, ref } from 'vue'
import type { SearchFieldFilterPayload, SearchHitView } from '@shared/ipc'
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
import NavIcon from './NavIcon.vue'

const emit = defineEmits<{
  (event: 'open-entry', entryId: string, branchId: string): void
}>()

const query = ref('')
const running = ref(false)
const error = ref<string | null>(null)

const filters = ref<SearchFieldFilterPayload[]>([])
const draft = ref<{ key: string; op: SearchFieldFilterPayload['op']; value: string }>({
  key: '',
  op: 'eq',
  value: ''
})

const result = ref<{
  hits: SearchHitView[]
  scanned: number
  skippedBranches: number
  skippedEntries: number
  complete: boolean
  message: string
} | null>(null)

const canSearch = computed(() => query.value.trim().length > 0 || filters.value.length > 0)

/** 数值型算子需要把输入转成数字，否则 gt/lt 永远不成立 */
const numericOps = ['gt', 'lt', 'gte', 'lte'] as const

function addFilter(): void {
  const key = draft.value.key.trim()
  if (!key) {
    error.value = '请填写字段名（模板里的 key，比如 pulls）。'
    return
  }
  if (!draft.value.value.trim()) {
    error.value = '请填写要比较的值。'
    return
  }

  let value: string | number | boolean = draft.value.value.trim()
  if ((numericOps as readonly string[]).includes(draft.value.op)) {
    const num = Number(value)
    if (Number.isNaN(num)) {
      error.value = `「${draft.value.op}」只能用于数字，请填一个数字。`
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
}

function removeFilter(index: number): void {
  filters.value.splice(index, 1)
}

async function doSearch(): Promise<void> {
  if (!canSearch.value) {
    error.value = '请输入关键词，或添加一个字段筛选条件。'
    return
  }
  error.value = null
  running.value = true
  try {
    const res = await window.bridge.searchRun({
      query: query.value,
      /* D29：Vue 的 reactive 是 Proxy，过不了 IPC 桥。
       * 必须传**普通值**——先深拷贝成 plain object 数组。 */
      fieldFilters: filters.value.map((f) => ({ ...f }))
    })
    if (!res.ok) {
      error.value = res.message
      result.value = null
      return
    }
    result.value = {
      hits: res.hits,
      scanned: res.scanned,
      skippedBranches: res.skippedBranches,
      skippedEntries: res.skippedEntries,
      complete: res.complete,
      message: res.message
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '搜索失败。'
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
      if (m.startsWith('fields.')) return `字段 ${m.slice(7)}`
      return m
    })
    .join(' · ')
}

onMounted(() => {
  // 面板打开时不自动搜索：空查询没有意义
})
</script>

<template>
  <div class="search">
    <div class="head">
      <NavIcon name="search" :size="20" class="glyph" />
      <h3>搜索</h3>
    </div>

    <label class="field">
      <span>关键词（标题 / 正文 / 字段值）</span>
      <input
        v-model="query"
        type="text"
        placeholder="输入关键词…"
        @keyup.enter="doSearch"
      />
    </label>

    <!-- 字段筛选 -->
    <div class="filter-block">
      <div class="filter-title">字段筛选（与关键词是“且”的关系）</div>

      <div v-if="filters.length > 0" class="active-filters">
        <span v-for="(f, i) in filters" :key="i" class="chip">
          {{ f.key }} {{ f.op }} {{ f.value }}
          <button class="chip-x" @click="removeFilter(i)">×</button>
        </span>
      </div>

      <div class="filter-row">
        <input v-model="draft.key" class="key-input" type="text" placeholder="字段 key" />
        <SelectField v-model="draft.op" :options="OP_OPTIONS" class="op-select" ariaLabel="比较方式" />
        <input v-model="draft.value" class="val-input" type="text" placeholder="值" />
        <button class="btn-ghost add-btn" @click="addFilter">添加</button>
      </div>
      <p class="hint">
        例：字段 <code>pulls</code> 选 <code>&gt;</code> 填 <code>50</code>，
        就会只保留抽数大于 50 的条目。
      </p>
    </div>

    <button class="btn-primary" :disabled="running || !canSearch" @click="doSearch">
      {{ running ? '正在搜索…' : '搜索' }}
    </button>

    <p v-if="error" class="error">{{ error }}</p>

    <!-- 结果 -->
    <div v-if="result" class="result">
      <!-- 不完整必须在最顶部，不能藏在列表末尾 -->
      <p v-if="!result.complete" class="warn-box">
        <strong>这份结果不完整。</strong>{{ result.message }}
      </p>
      <p v-else class="ok-text">{{ result.message }}</p>

      <p class="stats">
        搜索了 {{ result.scanned }} 条
        <template v-if="result.skippedBranches > 0">
          · {{ result.skippedBranches }} 个分支未搜
        </template>
      </p>

      <ul v-if="result.hits.length > 0" class="hits">
        <li v-for="hit in result.hits" :key="hit.entryId">
          <button class="hit" @click="emit('open-entry', hit.entryId, hit.branchId)">
            <div class="hit-head">
              <span class="hit-title">{{ hit.title || '（无标题）' }}</span>
              <span v-if="hit.security !== 'public'" class="hit-badge">{{ hit.security }}</span>
            </div>
            <div class="hit-path">{{ hit.branchPath }}</div>
            <div v-if="hit.snippet" class="hit-snippet">{{ hit.snippet }}</div>
            <div class="hit-meta">命中：{{ matchedLabel(hit.matchedIn) }}</div>
          </button>
        </li>
      </ul>
      <p v-else class="hint">没有匹配的条目。</p>
    </div>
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
}

.head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.head h3 {
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: 600;
}

.glyph {
  color: var(--muted);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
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
}

.hint {
  margin: 0;
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--muted);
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
}

.hit:hover {
  border-color: var(--accent);
}

.hit-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.hit-title {
  font-size: var(--fs-md);
  font-weight: 600;
}

.hit-badge {
  font-size: var(--fs-xs);
  color: var(--warn);
  border: 1px solid rgba(217, 140, 95, 0.4);
  border-radius: 3px;
  padding: 0 4px;
}

.hit-path {
  font-size: var(--fs-xs);
  color: var(--muted);
}

.hit-snippet {
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--dim);
}

.hit-meta {
  font-size: var(--fs-xs);
  color: var(--dim);
}

.error {
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--danger);
}
</style>
