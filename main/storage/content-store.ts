/**
 * 附件的内容寻址存储（AGENTS.md §4）：
 *   <root>/<sha256 前 2 位>/<sha256>
 *
 * 同一份字节只落一次盘；元数据在数据库里，文件本身永远不进 Git。
 */
import { createHash } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface StoredContent {
  sha256: string
  /** 绝对路径 */
  path: string
  size: number
  /** 这次调用是否真的写了文件（false = 已存在，命中同一份内容） */
  written: boolean
}

export function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** 只算路径，不落盘——校验/对账时用 */
export function contentPath(root: string, sha256: string): string {
  return join(root, sha256.slice(0, 2), sha256)
}

export async function saveContent(root: string, bytes: Uint8Array): Promise<StoredContent> {
  const sha256 = sha256Of(bytes)
  const path = contentPath(root, sha256)

  await mkdir(join(root, sha256.slice(0, 2)), { recursive: true })

  const existed = await stat(path).then(
    (info) => info.size === bytes.byteLength,
    () => false
  )
  if (!existed) {
    await writeFile(path, bytes)
  }

  return { sha256, path, size: bytes.byteLength, written: !existed }
}
