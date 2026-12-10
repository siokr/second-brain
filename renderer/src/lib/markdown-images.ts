export const IMAGE_WIDTHS = [25, 50, 75, 100] as const
export type ImageWidth = typeof IMAGE_WIDTHS[number] | null

export interface EditableMarkdownImage {
  key: string
  sha256: string
  alt: string
  width: ImageWidth
  start: number
  end: number
}

const IMAGE_MARKUP = /!\[([^\]]*)\]\(attachment:\/\/([0-9a-f]{64})\)(?:\{width=(25|50|75|100)%\})?/gi

export function collectEditableImages(source: string): EditableMarkdownImage[] {
  const ordinals = new Map<string, number>()
  const images: EditableMarkdownImage[] = []
  let match: RegExpExecArray | null = null
  while ((match = IMAGE_MARKUP.exec(source)) !== null) {
    const sha256 = match[2]!.toLowerCase()
    const ordinal = (ordinals.get(sha256) ?? 0) + 1
    ordinals.set(sha256, ordinal)
    images.push({
      key: `${sha256}:${ordinal}`,
      sha256,
      alt: match[1]!,
      width: match[3] ? Number(match[3]) as Exclude<ImageWidth, null> : null,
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
  const replacement = width === null ? base : `${base}{width=${width}%}`
  return `${source.slice(0, image.start)}${replacement}${source.slice(image.end)}`
}
