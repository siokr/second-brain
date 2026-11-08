/**
 * 字段相关的小工具（用户反馈 #11「默认自带个日期，且用户可改」）。
 *
 * 单独成文件而不是塞进 App.vue：这个判断（"哪些字段该有默认值"）
 * 后面 AI 提取、批量导入也会用到，收在一处比在三个地方各写一遍好。
 * AGENTS §2：同一个判断只许一处。
 */
import type { FieldValue, Template, TemplateField } from '@shared/domain'

const pad = (value: number): string => String(value).padStart(2, '0')

/**
 * 本地时区的今天，格式 YYYY-MM-DD。
 *
 * **不能用 `toISOString().slice(0,10)`**：那是 UTC，东八区下午 4 点之后
 * 会算成"明天"，日期字段就悄悄错一天——而且不报错，用户看不出来。
 */
export function todayLocal(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * 给还没有值的 date 字段填上今天。
 *
 * 只填空的：换模板时不该覆盖用户已经改过的日期。
 * 返回新对象而不是原地改，调用方（Vue 的 ref）才能感知变化。
 */
export function prefillDates(
  template: Template | null,
  current: Record<string, FieldValue>,
  today = todayLocal()
): Record<string, FieldValue> {
  if (!template) return current
  const next: Record<string, FieldValue> = { ...current }
  for (const field of template.fields as TemplateField[]) {
    if (field.type !== 'date') continue
    if (next[field.key]) continue
    next[field.key] = today
  }
  return next
}
