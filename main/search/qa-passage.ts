import { splitBodyBlocks } from '../../renderer/src/lib/markdown-images'
import { matchesEntry } from './index'

export const QA_MAX_CHARS = 400

export interface Passage {
  start: number
  end: number
  text: string
  truncated: boolean
}

/** 两种检索都只看连续正文。保留原始 UTF-16 下标，不用规范化后的字符串反推位置。 */
function* paragraphs(bodyMd: string) {
  for (const block of splitBodyBlocks(bodyMd)) {
    if (block.kind !== 'text') continue
    for (const line of block.text.matchAll(/[^\r\n]+/g)) {
      const paragraph = line[0].trim()
      // 编辑器的合法附件已被拆开。残缺标记和粘贴的图片数据整段排除。
      if (!paragraph || /attachment:|data:image\//i.test(paragraph)) continue
      yield { paragraph, offset: block.start + line.index! + line[0].indexOf(paragraph) }
    }
  }
}

/** 语义候选覆盖长段尾部，不跨行、跨附件拼接，也不切断代理对。 */
export function* semanticPassages(bodyMd: string): Generator<Passage> {
  for (const { paragraph, offset } of paragraphs(bodyMd)) {
    let from = 0
    let end = 0
    let count = 0
    for (const char of paragraph) {
      end += char.length
      if (++count < QA_MAX_CHARS && end < paragraph.length) continue
      yield {
        start: offset + from, end: offset + end,
        text: paragraph.slice(from, end), truncated: from > 0 || end < paragraph.length
      }
      from = end
      count = 0
    }
  }
}

/** 取首个命中段。字符预算按 Unicode 码点算，定位则沿用 JS 原文下标。 */
export function firstPassage(bodyMd: string, query: string): Passage | null {
  if (!matchesEntry({ title: '', bodyMd, fields: {} }, query, []).includes('body')) return null
  const needle = query.toLowerCase()
  for (const { paragraph, offset } of paragraphs(bodyMd)) {
    const hit = paragraph.toLowerCase().indexOf(needle)
    if (hit < 0) continue
    const chars = Array.from(paragraph)
    let from = 0
    if (chars.length > QA_MAX_CHARS) {
      // 某些字符转小写会变长，不能用小写文本下标直接切原文。
      let foldedOffset = 0
      let index = 0
      while (foldedOffset < hit) foldedOffset += chars[index++]!.toLowerCase().length
      const left = Math.floor((QA_MAX_CHARS - Array.from(query).length) / 2)
      from = Math.max(0, Math.min(index - left, chars.length - QA_MAX_CHARS))
    }
    const text = chars.slice(from, from + QA_MAX_CHARS).join('')
    if (!text.toLowerCase().includes(needle)) continue
    const start = offset + chars.slice(0, from).join('').length
    return { start, end: start + text.length, text, truncated: chars.length > QA_MAX_CHARS }
  }
  return null
}
