/**
 * 从模型输出里抠出一个 JSON 值（S6 与 S13 共用）。
 *
 * 为什么单独抽出来：模型最常见的两种毛病是「用 ```json 包起来」和
 * 「前后加一句解释」。两个切片各自写一份的话，迟早有一边忘了处理其中一种，
 * 表现是「同样的模型，提取能过、建议树报错」，而用户不会觉得是代码问题。
 */

/**
 * 容忍 ```json 包裹与前后废话，取出第一个 `{...}` 或 `[...]`。
 *
 * 只在**顶层**做裁剪：不尝试修复被截断的 JSON、不猜缺的引号——
 * 猜错会得到一棵看着合理但内容是编的树，比直接报错糟得多。
 */
export function parseJsonValue(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '')

  const objStart = trimmed.indexOf('{')
  const arrStart = trimmed.indexOf('[')

  /* 谁先出现就按谁裁；`{` 和 `[` 都没有 → 不是 JSON */
  const start =
    objStart === -1 ? arrStart : arrStart === -1 ? objStart : Math.min(objStart, arrStart)
  if (start === -1) throw new Error('AI 没有返回 JSON 对象')

  const end =
    trimmed[start] === '{' ? trimmed.lastIndexOf('}') : trimmed.lastIndexOf(']')
  if (end <= start) throw new Error('AI 没有返回 JSON 对象')

  return JSON.parse(trimmed.slice(start, end + 1))
}
