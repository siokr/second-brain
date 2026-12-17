/**
 * 只读镜像同步（S5）。
 *
 * 规则（m1-plan S5 / D16 / D51）：
 * - 真源 → 镜像单向；删镜像不影响真源
 * - 明文分支：`<root>/<角色>/<分支路径>/<日期>-<标题>.md` + `attachments/`
 * - 加密 / 严密分支：只写 `.encrypted-notice.md`，**不出现任何明文**
 * - 没加密的分支里也可能有条目本身密级更高（D51）：这些条目**不论保险库锁没锁**都不写明文、
 *   不复制附件，只在所属目录留一份 `.encrypted-notice.md` 占位
 * - 用 manifest 记录写过哪些文件，同步时清掉已经不该存在的（条目被删/分支被加密）
 */
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { Branch, Entry, Role } from '../../shared/domain'
import { isSensitiveLevel } from '../../shared/domain'
import type { Repositories } from '../repos'
import { contentPath } from '../storage/content-store'

const MANIFEST = '.mirror-manifest.json'
const NOTICE = '.encrypted-notice.md'
const NOTICE_TEXT = [
  '# 这部分记忆已加密',
  '',
  '该分支的密级为 `encrypted` 或 `strict`，只读镜像中不出现明文。',
  '打开 Second Brain 应用、输入分支密码后才能查看内容。',
  ''
].join('\n')
/* 分支本身没加密、只是里面有条目密级更高（或内容读不出来）时的占位。
 * 同一个文件名的原因：两种情况不会同时出现在一个目录里——整条分支敏感时这一层
 * 提前 continue，条目级敏感只发生在明文分支。 */
const ENTRY_NOTICE_TEXT = [
  '# 这里有密级更高的记忆',
  '',
  '这个分支下的部分条目密级为 `encrypted` 或 `strict`，只读镜像中不出现明文。',
  '打开 Second Brain 应用、输入分支密码后才能查看内容。',
  ''
].join('\n')

export interface MirrorSyncResult {
  root: string
  /** 真正写进镜像的明文条目数（锁定与解锁结果一致） */
  visibleEntries: number
  filesWritten: number
  filesRemoved: number
  /** 是否有个别分支/条目按密级只留了占位——只说有没有，不报数量（D51） */
  hasHidden: boolean
  at: number
}

interface Manifest {
  files: string[]
  lastSyncAt: number | null
}

function sanitize(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
  return cleaned.replace(/^\.+/, '') || '未命名'
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function dateOf(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

/* 敏感分支的判定唯一来源是 shared/domain 的 isSensitiveLevel；
 * 这里原来自己抄了一份 `encrypted || strict`，改密级规则时会漏。 */

/** 分支 id → 目录相对路径（角色/父/子） */
function branchDirs(branches: Branch[]): Map<string, string[]> {
  const byId = new Map(branches.map((branch) => [branch.id, branch]))
  const cache = new Map<string, string[]>()

  const pathOf = (branch: Branch): string[] => {
    const cached = cache.get(branch.id)
    if (cached) return cached
    const parts = [sanitize(branch.name)]
    let parent = branch.parentId ? byId.get(branch.parentId) : undefined
    while (parent) {
      parts.unshift(sanitize(parent.name))
      parent = parent.parentId ? byId.get(parent.parentId) : undefined
    }
    cache.set(branch.id, parts)
    return parts
  }

  for (const branch of branches) pathOf(branch)
  return cache
}

function frontmatter(input: {
  entry: Entry
  branchPath: string[]
  roles: Role[]
  templateName: string | null
  refPaths: string[]
}): string {
  const { entry, branchPath, roles, templateName, refPaths } = input
  const lines: string[] = ['---']
  lines.push(`id: ${entry.id}`)
  lines.push(`title: ${JSON.stringify(entry.title)}`)
  lines.push(`branch: ${JSON.stringify(branchPath.join(' / '))}`)
  lines.push(`roles: [${roles.map((role) => JSON.stringify(role.name)).join(', ')}]`)
  lines.push(`security: ${entry.security}`)
  if (templateName) lines.push(`template: ${JSON.stringify(templateName)}`)
  lines.push(`created: ${iso(entry.createdAt)}`)
  lines.push(`updated: ${iso(entry.updatedAt)}`)
  if (Object.keys(entry.fields ?? {}).length > 0) {
    lines.push('fields:')
    for (const [key, value] of Object.entries(entry.fields)) {
      lines.push(`  ${key}: ${JSON.stringify(value)}`)
    }
  }
  if (refPaths.length > 0) {
    lines.push('refs:')
    for (const path of refPaths) lines.push(`  - ${JSON.stringify(path)}`)
  }
  lines.push('---', '')
  return lines.join('\n')
}

export async function syncMirror(
  repos: Repositories,
  root: string,
  attachmentsRoot: string
): Promise<MirrorSyncResult> {
  const roles = repos.roles.list()
  const allBranches = roles.flatMap((role) => repos.branches.listByRole(role.id))
  const dirs = branchDirs(allBranches)
  const roleById = new Map(roles.map((role) => [role.id, role]))
  const templates = new Map(repos.templates.list().map((template) => [template.id, template]))
  const branchPathOf = (branchId: string): string[] => dirs.get(branchId) ?? []

  const desired = new Map<string, string>() // 相对路径 → 文件内容（text）
  const copies = new Map<string, string>() // 相对路径 → 源文件绝对路径
  let visibleEntries = 0
  let hasHidden = false

  for (const role of roles) {
    const roleDir = sanitize(role.name)
    const branches = repos.branches.listByRole(role.id)

    for (const branch of branches) {
      const dirParts = [roleDir, ...branchPathOf(branch.id)]
      const branchDir = join(root, ...dirParts)
      const noticeRel = relative(root, join(branchDir, NOTICE)).split('\\').join('/')

      if (isSensitiveLevel(branch.security)) {
        desired.set(noticeRel, NOTICE_TEXT)
        hasHidden = true
        continue
      }

      /* 明文分支里也可能有条目密级更高（D51）：entry.security 可以高于 branch.security，
       * 保险库锁着时 hydrate 还会把 title/bodyMd 清空并置 locked。
       * 两类都不写明文——否则解锁态会把敏感标题/正文原样落到磁盘上，
       * 锁定态则会写出一堆「日期-未命名.md」空壳。 */
      let hiddenInBranch = false
      const entries = repos.entries.listByBranch(branch.id, { limit: 1000 }).filter((entry) => entry.primaryBranchId === branch.id)
      for (const entry of entries) {
        if (isSensitiveLevel(entry.security) || entry.locked === true) {
          hiddenInBranch = true
          continue
        }

        visibleEntries += 1
        const fileName = `${dateOf(entry.createdAt)}-${sanitize(entry.title).slice(0, 60)}.md`
        const rel = [...dirParts, fileName].join('/')

        const entryRoles = entry.roleIds.map((id) => roleById.get(id)).filter((item): item is Role => Boolean(item))
        const template = entry.templateId ? (templates.get(entry.templateId) ?? null) : null
        const refs = repos.refs.listByEntry(entry.id).map((ref) => branchPathOf(ref.branchId).join(' / '))

        desired.set(rel, frontmatter({ entry, branchPath: [...branchPathOf(branch.id)], roles: entryRoles, templateName: template?.name ?? null, refPaths: refs }) + entry.bodyMd)

        // 附件：复制内容寻址文件到镜像里的 attachments/
        const attachments = repos.attachments.listByEntry(entry.id)
        for (const attachment of attachments) {
          const targetName = sanitize(attachment.filename) || `${attachment.sha256.slice(0, 8)}.bin`
          const relAttach = [...dirParts, 'attachments', targetName].join('/')
          copies.set(relAttach, contentPath(attachmentsRoot, attachment.sha256))
        }
      }

      /* 占位与明文条目可以同时存在：文件名不冲突，`.encrypted-notice.md` 也不是条目。
       * 位置在分支目录里，说明「这层还有内容没写出来」。 */
      if (hiddenInBranch) {
        desired.set(noticeRel, ENTRY_NOTICE_TEXT)
        hasHidden = true
      }
    }
  }

  // 读旧 manifest，算出要删的
  let previous: Manifest = { files: [], lastSyncAt: null }
  try {
    previous = JSON.parse(await readFile(join(root, MANIFEST), 'utf8')) as Manifest
  } catch {
    /* 首次同步 */
  }
  const previousFiles = new Set(previous.files ?? [])
  const nextFiles = new Set<string>([...desired.keys(), ...copies.keys()])

  const stale = [...previousFiles].filter((file) => !nextFiles.has(file))
  for (const file of stale) {
    await rm(join(root, file), { force: true })
    // 顺手清掉空目录（最多往上两级，别越界）
    let dir = dirname(join(root, file))
    for (let i = 0; i < 3 && dir.startsWith(root); i += 1) {
      const remaining = await readdir(dir).catch(() => ['x'])
      if (remaining.length > 0) break
      await rm(dir, { recursive: true, force: true })
      dir = dirname(dir)
    }
  }

  // 写文件
  let written = 0
  for (const [rel, content] of desired) {
    const target = join(root, rel)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content, 'utf8')
    written += 1
  }
  for (const [rel, source] of copies) {
    const target = join(root, rel)
    await mkdir(dirname(target), { recursive: true })
    const sourceExists = await stat(source).then(
      (info) => info.isFile(),
      () => false
    )
    if (!sourceExists) continue
    await copyFile(source, target)
    written += 1
  }

  const at = Date.now()
  const manifest: Manifest = { files: [...nextFiles].sort(), lastSyncAt: at }
  await mkdir(root, { recursive: true })
  await writeFile(join(root, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  return {
    root,
    visibleEntries,
    filesWritten: written,
    filesRemoved: stale.length,
    hasHidden,
    at
  }
}
