/**
 * S23D 统计界面的纯视图换算（D50）。
 *
 * 查询只返回「有记录的月份」。界面把首尾之间的空档补成 0，否则用户会把
 * 「图上没有那根柱」误读成「那个月不存在」。时间范围与无记录月数也在
 * 这里算一次，标题、说明、表格都引用同一份结果。
 */
import type { MonthBucket, RoleSlice } from '@shared/stats-ipc'

/** 按月柱状图的一个点。`recorded=false` 表示该月没有条目（补的 0）。 */
export interface MonthPoint {
  month: string
  count: number
  recorded: boolean
}

export interface MonthSeries {
  points: MonthPoint[]
  first: string
  last: string
  /** 首尾覆盖的自然月数（含无记录月） */
  totalMonths: number
  /** 有记录的月份数 */
  recordedMonths: number
  /** 首尾之间没有记录的月份数 */
  missingMonths: number
  /** 是否真的把空档月份补成了 0 点 */
  filled: boolean
}

/**
 * 最多补多少个月的空档。超出只画有记录的月份，避免几百根柱糊成一片；
 * 此时 `missingMonths` 仍照常给出，界面会有说明。
 */
export const MAX_FILLED_MONTHS = 240

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/

/** `YYYY-MM` → 连续月序号（用整数差算月份间隔）。 */
export function monthIndex(month: string): number {
  const [year, mon] = month.split('-').map(Number)
  return (year ?? 0) * 12 + ((mon ?? 1) - 1)
}

/** 月序号 → `YYYY-MM`。 */
export function monthText(index: number): string {
  const year = Math.floor(index / 12)
  const mon = (index % 12) + 1
  return `${String(year).padStart(4, '0')}-${String(mon).padStart(2, '0')}`
}

/** 把查询的月份桶换成连续月份序列（空档补 0）。 */
export function buildMonthSeries(byMonth: readonly MonthBucket[]): MonthSeries {
  const empty: MonthSeries = {
    points: [],
    first: '',
    last: '',
    totalMonths: 0,
    recordedMonths: 0,
    missingMonths: 0,
    filled: false
  }
  const valid = byMonth
    .filter((bucket) => MONTH_RE.test(bucket.month) && Number.isFinite(bucket.count))
    .slice()
    .sort((a, b) => a.month.localeCompare(b.month))
  if (valid.length === 0) return empty

  const counts = new Map<string, number>()
  for (const bucket of valid) counts.set(bucket.month, Math.max(0, Math.trunc(bucket.count)))
  const first = valid[0]!.month
  const last = valid[valid.length - 1]!.month
  const start = monthIndex(first)
  const totalMonths = monthIndex(last) - start + 1
  const missingMonths = Math.max(0, totalMonths - counts.size)
  const filled = totalMonths > 0 && totalMonths <= MAX_FILLED_MONTHS
  const points: MonthPoint[] = []
  if (filled) {
    for (let i = 0; i < totalMonths; i += 1) {
      const month = monthText(start + i)
      const count = counts.get(month)
      points.push({ month, count: count ?? 0, recorded: count !== undefined })
    }
  } else {
    for (const bucket of valid) {
      points.push({ month: bucket.month, count: counts.get(bucket.month) ?? 0, recorded: true })
    }
  }
  return { points, first, last, totalMonths, recordedMonths: counts.size, missingMonths, filled }
}

export interface RoleShareRow extends RoleSlice {
  /** 占「各角色归属条目数合计」的百分比（0–100）。 */
  percent: number
}

/**
 * 角色占比。同一条目可同时属于多个角色，所以分母是各角色计数之和，
 * 不是全局条目总数；界面必须把这一点写出来。
 */
export function withRoleShares(slices: readonly RoleSlice[]): { rows: RoleShareRow[]; total: number } {
  const safe = slices.map((slice) => ({ ...slice, count: Math.max(0, slice.count) }))
  const total = safe.reduce((sum, slice) => sum + slice.count, 0)
  return {
    total,
    rows: safe.map((slice) => ({ ...slice, percent: total > 0 ? (slice.count / total) * 100 : 0 }))
  }
}

/** 百分比文案：整数就不带小数，很小的非零份额写 `<0.1%`。 */
export function formatShare(percent: number): string {
  if (!Number.isFinite(percent) || percent <= 0) return '0%'
  if (percent < 0.1) return '<0.1%'
  const rounded = Math.round(percent * 10) / 10
  return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}%`
}

/** canvas 用的实际颜色（主题令牌解析后的值，而不是 `var(--…)` 文本）。 */
export interface ChartPalette {
  text: string
  dim: string
  accent: string
  line: string
  panel: string
  bg: string
}

/**
 * 读出主题令牌的真实颜色。
 *
 * Chart.js 在 canvas 里画图，不能直接吃 `var(--accent)`，而 `getPropertyValue`
 * 拿到的又是 `color-mix(...)` 文本。这里挂一个隐藏探针，让浏览器先把它算成
 * 具体颜色再读回来。主题切换后必须重新调用。
 */
export function readChartPalette(): ChartPalette {
  const probe = document.createElement('span')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.position = 'absolute'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  probe.style.width = '0'
  probe.style.height = '0'
  document.body.appendChild(probe)
  const read = (name: string): string => {
    probe.style.color = `var(${name})`
    const value = getComputedStyle(probe).color
    return value || '#888888'
  }
  try {
    return {
      text: read('--text'),
      dim: read('--dim'),
      accent: read('--accent'),
      line: read('--line'),
      panel: read('--panel'),
      bg: read('--bg')
    }
  } finally {
    probe.remove()
  }
}

/**
 * 给解析后的颜色加透明度（Chart.js 的网格线/柱色需要）。
 * 同时兼容 `rgb()`、`rgba()`、`#rgb`、`#rrggbb` 与 `color(srgb …)`。
 */
export function withAlpha(color: string, alpha: number): string {
  const value = color.trim()
  const hex = value.match(/^#([\da-f]{3}|[\da-f]{6})$/i)
  if (hex) {
    const raw = hex[1]!.length === 3
      ? hex[1]!.split('').map((ch) => ch + ch).join('')
      : hex[1]!
    const r = parseInt(raw.slice(0, 2), 16)
    const g = parseInt(raw.slice(2, 4), 16)
    const b = parseInt(raw.slice(4, 6), 16)
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  if (/^color\(/i.test(value)) {
    const body = value.replace(/^color\(/i, '').replace(/\)$/, '').split('/')[0] ?? ''
    const parts = body.trim().split(/\s+/)
    const r = Number(parts[1])
    const g = Number(parts[2])
    const b = Number(parts[3])
    if ([r, g, b].some(Number.isNaN)) return value
    return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`
  }
  const fn = value.match(/^rgba?\(([^)]+)\)$/i)
  if (!fn) return value
  const parts = fn[1]!.split(/[\s,/]+/).filter(Boolean).map(Number)
  const [r, g, b] = parts
  if (r === undefined || g === undefined || b === undefined || [r, g, b].some(Number.isNaN)) return value
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
