/**
 * 数值夹取（S14b 收拢）。
 *
 * 之前同一个判断写了三遍：`useUiScale` 的字号/图标范围、`NumberCombo` 的输入范围、
 * `FloatingTree` 的浮层尺寸范围。三处的边界值各写各的没问题（那是配置），
 * 但「取整 + 夹在 min 和 max 之间」这段逻辑必须只有一处 ——
 * 否则改了一处忘了另一处，就会出现"输入 12.6 在这边是 13、在那边是 12"。
 */

/** 取整后夹到 [min, max]。min > max 时以 min 为准（调用方不该这么传） */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}
