/**
 * 极小的 Markdown 渲染：只覆盖记忆条目真正会用到的几种标记。
 *
 * 安全第一：先整体转义 HTML，再套标签 —— 渲染结果里不可能出现用户输入的标签。
 * 不做的事（故意的）：原始 HTML、表格、脚注、脚注引用。要宁可少渲染，也不要引入注入面。
 */

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function inline(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
}

export function renderMarkdown(source: string): string {
  const lines = escapeHtml(source).split(/\r?\n/)
  const out: string[] = []
  let inCode = false
  let listOpen = false

  const closeList = (): void => {
    if (listOpen) {
      out.push('</ul>')
      listOpen = false
    }
  }

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeList()
      out.push(inCode ? '</code></pre>' : '<pre><code>')
      inCode = !inCode
      continue
    }
    if (inCode) {
      out.push(line)
      continue
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading) {
      closeList()
      const level = heading[1]!.length + 1 // h2..h5：h1 留给界面标题
      out.push(`<h${level}>${inline(heading[2]!)}</h${level}>`)
      continue
    }

    const item = /^\s*[-*]\s+(.*)$/.exec(line)
    if (item) {
      if (!listOpen) {
        out.push('<ul>')
        listOpen = true
      }
      out.push(`<li>${inline(item[1]!)}</li>`)
      continue
    }

    closeList()
    if (line.trim() === '') {
      out.push('')
    } else {
      out.push(`<p>${inline(line)}</p>`)
    }
  }

  closeList()
  if (inCode) out.push('</code></pre>')
  return out.join('\n')
}
