<script setup lang="ts">
/**
 * S23D 三块统计内容（D50 / D51）：
 * 1. 按月录入分布（主视图，Chart.js 柱状图）
 * 2. 角色占比（Chart.js 环图 + 文字图例）
 * 3. 分支热度（可读的横条列表，不用 canvas）
 *
 * 每个 canvas 都有文字等价的数值：月分布有逐月表格与 aria-label，
 * 角色占比有图例列表；分支热度本身就是文字行 + 数值。
 * canvas 读取的是主题令牌解析后的实际颜色，换主题时重建图表。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  LinearScale,
  Tooltip,
  type ChartConfiguration,
  type TooltipItem
} from 'chart.js'
import type { StatsSnapshot } from '@shared/stats-ipc'
import { roleColor } from '../lib/colors'
import {
  MAX_FILLED_MONTHS,
  buildMonthSeries,
  formatShare,
  readChartPalette,
  withAlpha,
  withRoleShares,
  type ChartPalette,
  type MonthSeries
} from '../lib/stats-view'
import { useTheme } from '../composables/useTheme'

/* 按需注册：只用柱状图、环图和 tooltip，避免把整套 Chart.js 打进包。 */
Chart.register(BarController, BarElement, CategoryScale, LinearScale, ArcElement, DoughnutController, Tooltip)

const props = defineProps<{ snapshot: StatsSnapshot }>()
const { theme } = useTheme()
const fillLimit = MAX_FILLED_MONTHS

const series = computed(() => buildMonthSeries(props.snapshot.byMonth))
const visibleOnly = computed(() => props.snapshot.visibleOnly)
const monthTitle = computed(() =>
  visibleOnly.value ? '可见条目按录入月分布' : '现存条目按录入月分布'
)

const roleRows = computed(() =>
  withRoleShares(props.snapshot.byRole).rows.map((row) => ({
    ...row,
    color: roleColor({ name: row.roleName })
  }))
)
const branches = computed(() => props.snapshot.byBranch)
const branchMax = computed(() => branches.value.reduce((max, row) => Math.max(max, row.count), 0))
function barWidth(count: number): string {
  if (branchMax.value <= 0 || count <= 0) return '0%'
  return `${Math.max((count / branchMax.value) * 100, 1.5)}%`
}

const monthAria = computed(() => {
  const value = series.value
  if (value.points.length === 0) return '按录入月分布：暂无数据'
  const prefix = visibleOnly.value ? '可见条目' : '现存条目'
  const missing = value.missingMonths > 0 ? `，${value.missingMonths} 个月无记录` : ''
  return `${prefix}按录入月分布柱状图：时间范围 ${value.first} 至 ${value.last}，共 ${value.totalMonths} 个月，其中 ${value.recordedMonths} 个月有记录${missing}。逐月数值见下方数据表。`
})
const roleAria = computed(() => {
  if (roleRows.value.length === 0) return '角色占比：暂无数据'
  const items = roleRows.value.map((row) => `${row.roleName} ${row.count} 条，占 ${formatShare(row.percent)}`)
  return `角色占比环图：${items.join('；')}。数字见旁边图例。`
})

const monthCanvas = ref<HTMLCanvasElement | null>(null)
const roleCanvas = ref<HTMLCanvasElement | null>(null)
let monthChart: Chart | null = null
let roleChart: Chart | null = null
let palette: ChartPalette = readChartPalette()
let fontFamily = 'sans-serif'
let fontSize = 12

function readFont(): void {
  const family = getComputedStyle(document.body).fontFamily
  fontFamily = family || 'sans-serif'
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  fontSize = Number.isFinite(size) && size > 0 ? size : 13
}

function destroyCharts(): void {
  monthChart?.destroy()
  monthChart = null
  roleChart?.destroy()
  roleChart = null
}

function tooltipStyle() {
  return {
    backgroundColor: palette.panel,
    titleColor: palette.text,
    bodyColor: palette.text,
    borderColor: palette.line,
    borderWidth: 1,
    padding: 8,
    displayColors: false,
    cornerRadius: 6
  }
}

function monthConfig(value: MonthSeries): ChartConfiguration<'bar'> {
  return {
    type: 'bar',
    data: {
      labels: value.points.map((point) => point.month),
      datasets: [
        {
          label: visibleOnly.value ? '可见条目数' : '现存条目数',
          data: value.points.map((point) => point.count),
          backgroundColor: withAlpha(palette.accent, 0.82),
          hoverBackgroundColor: palette.accent,
          borderRadius: 3,
          borderSkipped: false,
          maxBarThickness: 30,
          categoryPercentage: 0.82,
          barPercentage: 0.9
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 180 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipStyle(),
          callbacks: {
            title: (items: TooltipItem<'bar'>[]) => items[0]?.label ?? '',
            label: (item: TooltipItem<'bar'>) => {
              const point = value.points[item.dataIndex]
              if (!point || !point.recorded) return '该月无记录（0 条）'
              return `${visibleOnly.value ? '可见' : '现存'}条目 ${point.count} 条`
            }
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: palette.line },
          ticks: {
            color: palette.dim,
            font: { family: fontFamily, size: fontSize },
            maxRotation: 0,
            autoSkip: true,
            autoSkipPadding: 14
          }
        },
        y: {
          beginAtZero: true,
          border: { display: false },
          grid: { color: withAlpha(palette.line, 0.9) },
          ticks: {
            color: palette.dim,
            precision: 0,
            font: { family: fontFamily, size: fontSize }
          }
        }
      }
    }
  }
}

function roleConfig(): ChartConfiguration<'doughnut'> {
  const rows = roleRows.value
  return {
    type: 'doughnut',
    data: {
      labels: rows.map((row) => row.roleName),
      datasets: [
        {
          label: visibleOnly.value ? '可见条目数' : '现存条目数',
          data: rows.map((row) => row.count),
          backgroundColor: rows.map((row) => row.color),
          borderColor: palette.panel,
          borderWidth: 2,
          hoverOffset: 4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      animation: { duration: 180 },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipStyle(),
          callbacks: {
            label: (item: TooltipItem<'doughnut'>) => {
              const row = rows[item.dataIndex]
              return row ? `${row.roleName}：${row.count} 条（${formatShare(row.percent)}）` : ''
            }
          }
        }
      }
    }
  }
}

/** 重建两张 canvas 图：换主题、换快照都走这里，颜色与数据始终同源。 */
function renderCharts(): void {
  destroyCharts()
  palette = readChartPalette()
  readFont()
  const value = series.value
  if (monthCanvas.value && value.points.length > 0) {
    monthChart = new Chart(monthCanvas.value, monthConfig(value))
  }
  if (roleCanvas.value && roleRows.value.length > 0) {
    roleChart = new Chart(roleCanvas.value, roleConfig())
  }
}

onMounted(() => { renderCharts() })
watch(() => props.snapshot, () => { renderCharts() })
/* 主题模块先改写 documentElement 的令牌；等 DOM 更新后再读实际颜色重建。 */
watch(theme, async () => {
  await nextTick()
  renderCharts()
})
onBeforeUnmount(() => { destroyCharts() })
</script>

<template>
  <div class="charts" data-test="stats-charts">
    <!-- 主视图：现存条目按录入月分布 -->
    <article class="card month-card" data-test="stats-month">
      <header class="card-head">
        <h2 data-test="stats-month-title">{{ monthTitle }}</h2>
        <span class="tag">{{ visibleOnly ? '仅可见条目' : '现存条目' }}</span>
      </header>
      <p class="note">
        统计的是<b>{{ visibleOnly ? '可见条目' : '现存条目' }}按录入月分布</b>：按 <code>entry.created_at</code>（录入 / 导入确认时间）归入月份，
        <strong>不是事件发生时间</strong>；同一条目只计一次，已软删除的条目不参与。
        月份固定北京时间（Asia/Shanghai）。
      </p>
      <p v-if="series.points.length" class="range-line" data-test="stats-range">
        时间范围：<strong>{{ series.first }}</strong> 至 <strong>{{ series.last }}</strong> ·
        共 {{ series.totalMonths }} 个月，{{ series.recordedMonths }} 个月有记录<template v-if="series.missingMonths > 0">，{{ series.missingMonths }} 个月无记录（图中按 0 计）</template>。
      </p>
      <p v-if="series.missingMonths > 0 && !series.filled" class="note warn-note">
        跨度超过 {{ fillLimit }} 个月：图中只画有记录的月份，无记录月仍计入上面的时间范围。
      </p>
      <template v-if="series.points.length">
        <div class="chart-box month-box">
          <canvas ref="monthCanvas" role="img" :aria-label="monthAria" data-test="stats-month-canvas"></canvas>
        </div>
        <details class="data-table" data-test="stats-month-table">
          <summary>查看逐月数值（{{ series.points.length }} 个月）</summary>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">月份（北京时间）</th>
                  <th scope="col" class="num">{{ visibleOnly ? '可见条目' : '现存条目' }}</th>
                  <th scope="col">记录</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="point in series.points" :key="point.month" :class="{ zero: !point.recorded }">
                  <th scope="row" class="mono">{{ point.month }}</th>
                  <td class="num">{{ point.count }} 条</td>
                  <td>{{ point.recorded ? '有记录' : '无记录' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </template>
      <p v-else class="note">暂无按月数据。</p>
    </article>

    <!-- 角色占比 -->
    <article class="card role-card" data-test="stats-role">
      <header class="card-head">
        <h2>{{ visibleOnly ? '可见条目角色占比' : '角色占比' }}</h2>
        <span class="tag">{{ visibleOnly ? '仅可见条目' : '按角色归属条目计' }}</span>
      </header>
      <template v-if="roleRows.length">
        <div class="role-layout">
          <div class="chart-box role-box">
            <canvas ref="roleCanvas" role="img" :aria-label="roleAria" data-test="stats-role-canvas"></canvas>
          </div>
          <ul class="legend" data-test="stats-role-list" :aria-label="visibleOnly ? '可见条目角色占比数值' : '角色占比数值'">
            <li v-for="row in roleRows" :key="row.roleId" data-test="stats-role-item">
              <span class="swatch" :style="{ background: row.color }" aria-hidden="true"></span>
              <span class="name" :title="row.roleName">{{ row.roleName }}</span>
              <span class="value"><strong>{{ row.count }}</strong> 条 · {{ formatShare(row.percent) }}</span>
            </li>
          </ul>
        </div>
        <p class="note">
          占比按各角色归属条目数合计计算；同一条目可同时属于多个角色，所以各角色条数相加可能大于{{ visibleOnly ? '可见' : '现存' }}条目总数。
        </p>
      </template>
      <p v-else class="note">暂无角色归属数据。</p>
    </article>

    <!-- 分支热度：文字行 + 横条，不依赖 canvas -->
    <article class="card branch-card" data-test="stats-branch">
      <header class="card-head">
        <h2>{{ visibleOnly ? '可见分支热度' : '分支热度' }}</h2>
        <span class="tag">{{ visibleOnly ? '仅可见条目' : '按分支的主条目数' }}</span>
      </header>
      <ol v-if="branches.length" class="bars" data-test="stats-branch-list" :aria-label="visibleOnly ? '可见分支热度数值' : '分支热度数值'">
        <li v-for="row in branches" :key="row.branchId" data-test="stats-branch-item">
          <div class="bar-row">
            <span class="name" :title="row.branchName">{{ row.branchName }}</span>
            <span class="value"><strong>{{ row.count }}</strong> 条</span>
          </div>
          <div class="bar-track" aria-hidden="true"><span class="bar-fill" :style="{ width: barWidth(row.count) }"></span></div>
        </li>
      </ol>
      <p v-else class="note">暂无分支数据。</p>
      <p class="note">{{ visibleOnly ? '以下只含可见条目；' : '' }}按分支的主条目数统计，不含旁支引用。</p>
    </article>
  </div>
</template>

<style scoped>
.charts { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.card { min-width: 0; padding: 16px 18px; border: 1px solid var(--line); border-radius: var(--ctl-radius); background: var(--panel); }
.card-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; margin: 0 0 4px; }
.card-head h2 { margin: 0; font-size: var(--fs-lg); font-weight: 600; color: var(--text); }
.tag { font-size: var(--fs-xs); color: var(--dim); border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; white-space: nowrap; }
.note { margin: 6px 0 0; font-size: var(--fs-xs); line-height: 1.65; color: var(--dim); }
.note b { color: var(--muted); font-weight: 600; }
.note strong { color: var(--muted); font-weight: 600; }
.note code { font-family: var(--font-mono); font-size: var(--fs-xs); color: var(--muted); }
.warn-note { color: var(--warn-fg); }
.range-line { margin: 8px 0 0; font-size: var(--fs-sm); color: var(--muted); line-height: 1.6; font-variant-numeric: tabular-nums; }
.range-line strong { color: var(--text); font-weight: 600; font-family: var(--font-mono); }
.chart-box { position: relative; width: 100%; min-width: 0; margin-top: 12px; }
.chart-box canvas { display: block; max-width: 100%; }
.month-box { height: 240px; }
.role-layout { display: flex; flex-wrap: wrap; align-items: center; gap: 18px; margin-top: 10px; min-width: 0; }
.role-box { flex: 0 1 190px; width: 190px; height: 190px; min-width: 140px; margin-top: 0; }
.legend { flex: 0 1 360px; min-width: 220px; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 7px; }
.legend li { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: var(--fs-sm); }
.swatch { flex: none; width: 10px; height: 10px; border-radius: 2px; }
.name { min-width: 0; flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
.value { flex: none; color: var(--dim); font-size: var(--fs-xs); white-space: nowrap; font-variant-numeric: tabular-nums; }
.value strong { color: var(--text); font-weight: 600; }
.data-table { margin-top: 10px; font-size: var(--fs-xs); color: var(--dim); }
.data-table summary { cursor: pointer; width: fit-content; padding: 2px 0; color: var(--muted); }
.data-table summary:hover { color: var(--text); }
.table-wrap { max-height: 260px; overflow: auto; margin-top: 8px; border: 1px solid var(--line); border-radius: 6px; }
table { width: 100%; border-collapse: collapse; font-size: var(--fs-xs); }
th, td { padding: 5px 9px; text-align: left; border-bottom: 1px solid var(--line); white-space: nowrap; }
thead th { position: sticky; top: 0; background: var(--panel-2); color: var(--muted); font-weight: 600; }
tbody tr:last-child th, tbody tr:last-child td { border-bottom: 0; }
tbody th { font-weight: 400; color: var(--text); }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
.mono { font-family: var(--font-mono); }
tr.zero { color: var(--dim); }
.bars { margin: 10px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 9px; }
.bars li { min-width: 0; }
.bar-row { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; min-width: 0; }
.bar-row .name { font-size: var(--fs-sm); }
.bar-row .value { font-size: var(--fs-xs); }
.bar-track { height: 6px; margin-top: 4px; border-radius: 3px; background: var(--ctl-bg); overflow: hidden; }
.bar-fill { display: block; height: 100%; border-radius: 3px; background: var(--accent); opacity: 0.82; }
.role-card .note, .branch-card .note { margin-top: 10px; }
@media (max-width: 720px) {
  .card { padding: 12px 12px 14px; }
  .month-box { height: 210px; }
  .role-box { flex-basis: 160px; width: 160px; height: 160px; }
}
</style>
