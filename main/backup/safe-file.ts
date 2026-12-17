import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

export interface SafeReadOptions {
  maxBytes: number
  label: string
  root?: string
}

/** Read a regular file through one descriptor; reject links, size races and root escapes. */
export function readRegularFileLimited(path: string, options: SafeReadOptions): Buffer {
  const resolved = resolve(path)
  const beforeLink = lstatSync(resolved)
  if (!beforeLink.isFile() || beforeLink.isSymbolicLink()) throw new Error(`${options.label}不是普通文件或是链接`)
  const rootPath = options.root ? resolve(options.root) : null
  const root = rootPath ? realpathSync.native(rootPath) : null
  if (root && rootPath) {
    if (lstatSync(rootPath).isSymbolicLink()) throw new Error(`${options.label}根目录不能是链接`)
    assertInside(rootPath, dirname(resolved), `${options.label}父目录`)
    assertNoLinkedSegments(rootPath, dirname(resolved), options.label)
    assertInside(root, realpathSync.native(dirname(resolved)), `${options.label}父目录`)
  }

  const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0
  const fd = openSync(resolved, constants.O_RDONLY | noFollow)
  try {
    const before = fstatSync(fd)
    if (!before.isFile() || !Number.isSafeInteger(before.size) || before.size < 0 || before.size > options.maxBytes) {
      throw new Error(`${options.label}大小异常或超过 ${options.maxBytes} 字节上限`)
    }
    if (beforeLink.dev !== before.dev || beforeLink.ino !== before.ino) {
      throw new Error(`${options.label}打开前发生路径替换`)
    }
    if (root) assertInside(root, realpathSync.native(resolved), options.label)
    const bytes = Buffer.allocUnsafe(before.size)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, Math.min(bytes.length - offset, 1024 * 1024), null)
      if (count === 0) throw new Error(`${options.label}读取期间缩短`)
      offset += count
    }
    const after = fstatSync(fd)
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || bytes.length !== before.size) {
      throw new Error(`${options.label}读取期间发生替换或大小变化`)
    }
    const afterLink = lstatSync(resolved)
    if (!afterLink.isFile() || afterLink.isSymbolicLink() || afterLink.dev !== before.dev || afterLink.ino !== before.ino) {
      throw new Error(`${options.label}读取期间发生路径替换`)
    }
    return bytes
  } finally {
    closeSync(fd)
  }
}

function assertNoLinkedSegments(root: string, parent: string, label: string): void {
  const rel = relative(root, parent)
  let current = root
  for (const segment of rel.split(/[\\/]/).filter(Boolean)) {
    current = join(current, segment)
    if (lstatSync(current).isSymbolicLink()) throw new Error(`${label}父目录不能包含链接`)
  }
}

function assertInside(root: string, candidate: string, label: string): void {
  const rel = relative(root, candidate)
  if (rel === '..' || rel.startsWith(`..\\`) || rel.startsWith('../') || isAbsolute(rel)) throw new Error(`${label}逃出允许目录`)
}
