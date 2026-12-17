/**
 * Markdown 渲染（S9）：给 AI 用，可粘贴。
 *
 * ## 为什么文件头必须写「这是导出快照，不是真源」
 *
 * 导出的 Markdown 会流到各种地方：粘贴进 ChatGPT、发到群里、扔进笔记软件。
 * 用户在别处看到这个文件时，需要知道「它可能已经过期」。
 * 不写的话，改过的记忆和导出文件会长期并存，谁也不知道哪个是真的。
 *
 * ## 锁定导致的不完整必须在顶部写，不能藏在文末
 *
 * 用户拿到一个「看起来完整」的导出文件是最糟的结果。所以：
 * - 顶部有醒目的一段：有内容因锁定没导出，解锁后重新导出才能拿到
 * - 受影响的分支位置还留一行占位
 * 这样无论是从头读还是直接搜到某一条，都能看到缺口。
 *
 * ## 但不许写「N 条」（D51）
 *
 * 条数、条目 id、逐条跳过记录都能用来推算加密分支的规模。
 * 所以这里只分「有缺口 / 没缺口」两种文案，一条和多条完全一样。
 */
import type { ExportBundle, ExportEntry } from './collect'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function iso(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function renderFieldTable(fields: Record<string, unknown>): string {
  const keys = Object.keys(fields)
  if (keys.length === 0) return ''
  const rows = keys.map((k) => {
    const v = fields[k]
    const text = v === null || v === undefined ? '' : String(v)
    // 表格里的竖线必须转义，否则列会错位
    return `| ${k.replace(/\|/g, '\\|')} | ${text.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`
  })
  return ['', '| 字段 | 值 |', '| --- | --- |', ...rows].join('\n')
}

function renderEntry(entry: ExportEntry): string {
  const lines: string[] = []
  lines.push(`### ${entry.title || '（无标题）'}`)
  const meta = [`修改于 ${iso(entry.updatedAt)}`]
  if (entry.templateName) meta.push(`模板 ${entry.templateName}`)
  if (entry.security !== 'public') meta.push(`密级 ${entry.security}`)
  lines.push(`*${meta.join(' · ')}*`)
  lines.push('')
  if (entry.bodyMd.trim()) {
    lines.push(entry.bodyMd.trimEnd())
  } else {
    lines.push('*（无正文）*')
  }
  const table = renderFieldTable(entry.fields)
  if (table) lines.push(table)
  return lines.join('\n')
}

/**
 * 渲染成 Markdown。
 *
 * 结构：文件头（含完整性声明）→ 按角色分组 → 按分支分组 → 条目。
 * 分组是为了让粘贴给 AI 时，层级信息不丢——分支路径本身就是重要的上下文。
 */
export function renderMarkdown(bundle: ExportBundle): string {
  const out: string[] = []

  /* 缺口只在两处判断：顶部声明与范围行。判断一次，两处共用。
   * 只看分支上的布尔——`bundle.skippedCount` 是 `.vault` 包摘要专用的例外值，
   * 明文文件一旦读它，就等于把精确条数写进了不加密的地方。 */
  const hasGap = bundle.branches.some((b) => b.hasSkipped)

  out.push('# Second Brain 导出')
  out.push('')
  out.push(`- 导出时间：${iso(bundle.at)}`)
  out.push(`- 范围：${bundle.scopeLabel}`)
  /* D51：条目数本身可以写，但必须说清它只覆盖这次真的导出来的内容，
   * 不能被读成「库里一共就这么几条」。 */
  out.push(
    hasGap
      ? `- 条目数：${bundle.entries.length}（**只含本次导出成功的部分**，不是全库总数）`
      : `- 条目数：${bundle.entries.length}`
  )
  out.push(
    '- **这是一份导出快照，不是真源**。改动请回到应用里做，否则此处与库会分叉。'
  )

  /* ── 完整性声明：锁定时必须在顶部醒目说明（不报条数，D51）────── */
  if (hasGap) {
    out.push('')
    out.push('> ## ⚠️ 这份导出是**不完整**的')
    out.push('>')
    out.push(
      '> - 有内容因为保险库**锁定**或内容读不出来而**没有导出**。'
    )
    out.push(
      '> - 解锁后重新导出，才能拿到这些内容。缺了多少条这里不作说明。'
    )
    out.push('>')
    out.push('> 缺失的位置在下方对应分支里也留了标记，不要以为那里本来是空的。')
  }

  if (bundle.vaultLocked) {
    out.push('')
    out.push('> 本次导出时保险库为锁定状态，加密分支一律只留占位。')
  }

  /* ── 按角色 / 分支分组 ──────────────────────────────── */
  const byBranch = new Map<string, ExportEntry[]>()
  for (const entry of bundle.entries) {
    const list = byBranch.get(entry.branchId) ?? []
    list.push(entry)
    byBranch.set(entry.branchId, list)
  }

  for (const role of bundle.roles) {
    const roleBranches = bundle.branches.filter((b) => b.roleName === role.name)
    if (roleBranches.length === 0) continue

    /* 该角色下有没有任何可导出的内容？没有就整个角色跳过，
     * 免得导出一堆只有标题的空壳。 */
    const hasContent = roleBranches.some((b) => b.entryCount > 0)
    if (!hasContent && !roleBranches.some((b) => b.hasSkipped)) continue

    out.push('')
    out.push(`## 角色：${role.name}`)

    for (const branch of roleBranches) {
      const entries = byBranch.get(branch.id) ?? []
      if (entries.length === 0 && !branch.hasSkipped) continue

      out.push('')
      out.push(`### ${branch.path.split(' / ').pop() ?? branch.path}`)
      out.push(`*分支路径：${branch.path}*`)

      if (entries.length === 0 && branch.hasSkipped) {
        /* 整个分支一条都没导出：这里必须写清楚，否则读者会以为分支是空的 */
        out.push('')
        out.push(
          '> 该分支有内容未导出（保险库锁定 / 内容损坏），这里不是空的。' +
            '解锁后重新导出才能拿到。'
        )
        continue
      }

      for (const entry of entries) {
        out.push('')
        out.push(renderEntry(entry))
      }

      if (branch.hasSkipped) {
        out.push('')
        out.push('> 另有内容未导出（保险库锁定 / 内容损坏）。')
      }
    }
  }

  if (bundle.entries.length === 0) {
    out.push('')
    out.push('*本次没有导出任何条目。*')
  }

  out.push('')
  out.push('---')
  out.push('')
  out.push(
    '**安全提示**：这份文件是**明文**，不再受保险库保护。' +
      '请勿放进网盘 / Git / 共享目录，用完及时删除。'
  )
  out.push('')

  return out.join('\n')
}
