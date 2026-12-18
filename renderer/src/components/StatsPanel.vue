<script setup lang="ts">
/**
 * S23D 统计页面（D50 / D51）。
 *
 * 全页展示三个指标：现存条目按录入月分布（主视图）、角色占比、分支热度。
 * 每次取数都走 `window.bridge.statsQuery()`：主进程按调用当时的保险库
 * 锁定状态裁剪，渲染层不缓存「解锁态数字」到锁定之后继续显示。
 * 锁定态下每个标题、总数都改成「可见」口径，`hasHidden` 只提示存在隐藏
 * 内容，不出现任何被隐藏的数量。
 */
import { computed, onMounted, ref, watch } from 'vue'
import type { StatsSnapshot } from '@shared/stats-ipc'
import { buildMonthSeries } from '../lib/stats-view'
import NavIcon from './NavIcon.vue'
import StatsCharts from './StatsCharts.vue'

const props = defineProps<{ vaultLocked?: boolean }>()

const snapshot = ref<StatsSnapshot | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
let loadSeq = 0

async function load(): Promise<void> {
  const seq = ++loadSeq
  loading.value = true
  error.value = null
  /* 先清旧快照：锁定/解锁切换期间绝不显示上一个口径的数字（D51）。 */
  snapshot.value = null
  try {
    const next = await window.bridge.statsQuery()
    if (seq !== loadSeq) return
    /* 渲染层认为已锁定时，绝不能接受「未裁剪」的响应（D51）。
     * 反向的差异是主进程更保守（例如保险库还没设主密码时 main 也按可见口径算），
     * 这时照 snapshot.visibleOnly 用可见口径展示即可。 */
    if (props.vaultLocked && !next.visibleOnly) {
      error.value = '统计口径与保险库锁定状态不一致'
      return
    }
    snapshot.value = next
  } catch (err) {
    if (seq === loadSeq) error.value = err instanceof Error ? err.message : String(err)
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

/* 锁定/解锁时立刻重取：由主进程按当前状态裁剪，旧响应由 loadSeq 丢弃。 */
watch(() => props.vaultLocked, () => { void load() })
onMounted(() => { void load() })

const locked = computed(() => snapshot.value?.visibleOnly === true)
const vaultIsLocked = computed(() => props.vaultLocked === true)
const isEmpty = computed(() => snapshot.value !== null && snapshot.value.totalEntries === 0)
const overviewLabel = computed(() => (locked.value ? '可见条目' : '现存条目'))
const monthTitle = computed(() =>
  locked.value ? '可见条目按录入月分布' : '现存条目按录入月分布'
)
const range = computed(() => (snapshot.value ? buildMonthSeries(snapshot.value.byMonth) : null))
</script>

<template>
  <section
    class="stats-panel"
    data-test="stats-panel"
    :data-visible-only="snapshot ? String(snapshot.visibleOnly) : 'pending'"
    aria-labelledby="stats-title"
  >
    <header class="panel-head">
      <h2 id="stats-title" class="label">统计</h2>
      <span class="head-note">{{ locked ? '可见条目' : '现存条目' }}按录入月分布 · 角色占比 · 分支热度</span>
      <button type="button" class="btn-secondary" data-test="stats-refresh" :disabled="loading" @click="load">
        {{ loading ? '加载中…' : '刷新' }}
      </button>
    </header>

    <div class="stats-body">
      <p v-if="error" class="banner danger" role="alert" data-test="stats-error">
        统计加载失败：{{ error }} 请点「刷新」重试。
      </p>
      <p v-if="loading && !snapshot" class="state" role="status" data-test="stats-loading">正在加载统计…</p>

      <template v-else-if="snapshot">
        <!-- D51：锁定态最先说清口径，再显示数字 -->
        <p v-if="snapshot.visibleOnly" class="banner locked" role="status" data-test="stats-locked-banner">
          <NavIcon name="lock" :size="14" />
          <span v-if="vaultIsLocked">
            保险库已锁定：以下统计只覆盖<strong>可见</strong>条目（public / shared），<strong>不代表全库总数</strong>。
          </span>
          <span v-else>
            当前为<strong>可见</strong>口径：以下统计只覆盖可见条目（public / shared），<strong>不代表全库总数</strong>。
          </span>
        </p>
        <p v-if="snapshot.visibleOnly && snapshot.hasHidden" class="banner warn" data-test="stats-hidden-hint">
          有锁定内容未显示，解锁后查看。
        </p>
        <p class="scope" data-test="stats-scope">{{ snapshot.scope }}</p>

        <div v-if="isEmpty" class="empty-state" data-test="stats-empty">
          <p class="empty-eyebrow" data-test="stats-month-title">{{ monthTitle }}</p>
          <template v-if="snapshot.visibleOnly && snapshot.hasHidden">
            <h2>当前没有可见条目</h2>
            <p>当前只统计可见（public / shared）条目，不能据此判断全库有没有内容。</p>
            <p>解锁后查看完整统计。</p>
          </template>
          <template v-else>
            <h2>还没有条目</h2>
            <p>新增或导入第一条记忆后，这里会按录入月展示现存条目的分布。</p>
          </template>
        </div>

        <template v-else>
          <div class="overview" data-test="stats-overview">
            <article class="card summary">
              <h3 class="eyebrow">{{ overviewLabel }}</h3>
              <p class="total">
                <span class="num" data-test="stats-total">{{ snapshot.totalEntries }}</span>
                <span class="unit">条</span>
              </p>
              <p class="hint">
                {{ snapshot.visibleOnly
                  ? '仅可见（public / shared）条目，不代表全库总数。'
                  : '现存条目；已软删除的条目不参与统计。' }}
              </p>
            </article>
            <article class="card summary">
              <h3 class="eyebrow">时间范围（北京时间）</h3>
              <p class="range" data-test="stats-overview-range">{{ range?.first }} 至 {{ range?.last }}</p>
              <p class="hint">
                共 {{ range?.totalMonths }} 个月，{{ range?.recordedMonths }} 个月有记录<template
                  v-if="range && range.missingMonths > 0"
                >，{{ range.missingMonths }} 个月无记录</template>。
              </p>
            </article>
          </div>

          <StatsCharts :snapshot="snapshot" />
        </template>
      </template>
    </div>
  </section>
</template>

<style scoped>
.stats-panel {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--bg);
  color: var(--text);
}
.panel-head {
  position: sticky;
  top: 0;
  z-index: 3;
  flex: 0 0 auto;
  min-height: 40px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 6px 16px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}
.label {
  margin: 0;
  font-size: var(--fs-sm);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--text);
}
.head-note {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-xs);
  color: var(--dim);
}
.panel-head .btn-secondary { margin-left: auto; }
.stats-body {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 16px 18px 28px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.banner {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0;
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: var(--ctl-radius);
  font-size: var(--fs-sm);
  line-height: 1.55;
}
.banner :deep(svg) { flex: none; margin-top: 2px; }
.banner strong { font-weight: 600; }
.banner.locked { background: var(--warn-bg); border-color: var(--warn-line); color: var(--warn-fg); }
.banner.warn { background: var(--warn-bg); border-color: var(--warn-line); color: var(--warn-fg); }
.banner.danger { background: var(--danger-bg); border-color: var(--danger-line); color: var(--danger-fg); }
.scope {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--dim);
  line-height: 1.6;
}
.state {
  margin: 0;
  padding: 36px 0;
  text-align: center;
  color: var(--dim);
  font-size: var(--fs-sm);
}
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  padding: 44px 20px 52px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--ctl-radius);
  background: var(--panel);
  text-align: center;
}
.empty-state .empty-eyebrow {
  margin: 0;
  font-size: var(--fs-xs);
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--muted);
}
.empty-state h2 {
  margin: 2px 0 0;
  font-size: var(--fs-xl);
  font-weight: 600;
  color: var(--text);
}
.empty-state p {
  margin: 0;
  max-width: 44em;
  font-size: var(--fs-sm);
  color: var(--dim);
  line-height: 1.6;
}
.overview {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(210px, 100%), 1fr));
  gap: 12px;
}
.card {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: var(--ctl-radius);
  background: var(--panel);
}
.summary .eyebrow {
  margin: 0 0 6px;
  font-size: var(--fs-xs);
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--muted);
}
.total { margin: 0; display: flex; align-items: baseline; gap: 4px; }
.total .num {
  font-family: var(--font-mono);
  font-size: calc(var(--fs-xl) * 1.5);
  font-weight: 600;
  line-height: 1.2;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.total .unit { font-size: var(--fs-sm); color: var(--dim); }
.range {
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.hint {
  margin: 6px 0 0;
  font-size: var(--fs-xs);
  color: var(--dim);
  line-height: 1.55;
}
@media (max-width: 720px) {
  .stats-body { padding: 12px 12px 22px; }
  .panel-head { padding: 6px 12px; }
  .head-note { display: none; }
}
</style>
