export const MIN_IMAGE_WIDTH = 10
export const MAX_IMAGE_WIDTH = 100
export type ImageWidth = number | null

export interface EditableMarkdownImage {
  key: string
  sha256: string
  alt: string
  width: ImageWidth
  start: number
  end: number
}

export interface EditableTextBlock {
  kind: 'text'
  key: string
  start: number
  end: number
  text: string
}

export interface EditableImageBlock extends EditableMarkdownImage {
  kind: 'image'
}

export type EditableBodyBlock = EditableTextBlock | EditableImageBlock

const IMAGE_MARKUP = /!\[([^\]]*)\]\(attachment:\/\/([0-9a-f]{64})\)(?:\{width=(\d{1,3})%\})?/gi

/** 宽度只接受 MIN..MAX 的整数百分比（拖拽缩放时用来夹住结果） */
export function clampImageWidth(value: number): number {
  return Math.min(MAX_IMAGE_WIDTH, Math.max(MIN_IMAGE_WIDTH, Math.round(value)))
}

export function collectEditableImages(source: string): EditableMarkdownImage[] {
  const ordinals = new Map<string, number>()
  const images: EditableMarkdownImage[] = []
  let match: RegExpExecArray | null = null
  while ((match = IMAGE_MARKUP.exec(source)) !== null) {
    const sha256 = match[2]!.toLowerCase()
    const ordinal = (ordinals.get(sha256) ?? 0) + 1
    ordinals.set(sha256, ordinal)
    const raw = match[3] === undefined ? null : Number(match[3])
    images.push({
      key: `${sha256}:${ordinal}`,
      sha256,
      alt: match[1]!,
      width: raw === null || !Number.isFinite(raw) ? null : clampImageWidth(raw),
      start: match.index,
      end: match.index + match[0].length
    })
  }
  return images
}

export function setMarkdownImageWidth(source: string, key: string, width: ImageWidth): string {
  const image = collectEditableImages(source).find(item => item.key === key)
  if (!image) return source
  const base = `![${image.alt}](attachment://${image.sha256})`
  const replacement = width === null ? base : `${base}{width=${clampImageWidth(width)}%}`
  return `${source.slice(0, image.start)}${replacement}${source.slice(image.end)}`
}

/**
 * 把正文拆成「文本块 / 图片块」：编辑框里图片要直接显示在原位，
 * 文本块仍是纯 Markdown 文本（textarea），拼回去与原文逐字节相同。
 */
export function splitBodyBlocks(source: string): EditableBodyBlock[] {
  const blocks: EditableBodyBlock[] = []
  let cursor = 0
  for (const image of collectEditableImages(source)) {
    if (image.start > cursor) {
      blocks.push({ kind: 'text', key: `text-${cursor}`, start: cursor, end: image.start, text: source.slice(cursor, image.start) })
    }
    blocks.push({ ...image, kind: 'image' })
    cursor = image.end
  }
  if (cursor < source.length || blocks.length === 0) {
    blocks.push({ kind: 'text', key: `text-${cursor}`, start: cursor, end: source.length, text: source.slice(cursor) })
  }
  return blocks
}
