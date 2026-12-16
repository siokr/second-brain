/**
 * 极小的 Markdown 渲染：只覆盖记忆条目真正会用到的几种标记。
 *
 * 安全第一：先整体转义 HTML，再套标签 —— 渲染结果里不可能出现用户输入的标签。
 * 不做的事（故意的）：原始 HTML、表格、脚注、脚注引用。要宁可少渲染，也不要引入注入面。
 *
 * ## 内嵌附件（#12）
 *
 * `![](attachment://<sha256>)` 会渲染成 `<img>`，`src` 指向一个**由调用方提供的
 * data URL**。注意这里只处理"用户用这种写法引用附件"，**不会**自己去读文件：
 * 渲染是同步纯函数，而读附件是异步 IPC。
 *
 * 为什么 `src` 必须由调用方给：如果这里直接输出 `attachment://sha`，
 * Chromium 不认识这个协议、图片显示不出来；而放开 `file://` 又会把
 * 任意本地路径变成可加载资源。所以让调用方把**已经解码好的 data URL** 塞进来，
 * 渲染器只负责把它放进 img 标签 —— 谁能被渲染，完全由调用方决定。
 */

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 附件引用的写法：`![alt](attachment://<sha256>)` */
const ATTACHMENT_REF = /^attachment:\/\/([0-9a-f]{64})$/i

/** 从一段文本里抽出所有附件引用（App 用它去预取 data URL） */
export function collectAttachmentRefs(source: string): string[] {
  const found = new Set<string>()
  const re = /!\[[^\]]*\]\(attachment:\/\/([0-9a-f]{64})\)/gi
  let match: RegExpExecArray | null = null
  while ((match = re.exec(source)) !== null) {
    found.add(match[1]!.toLowerCase())
  }
  return [...found]
}

/** 把一段已经转义的文本里的图片标记换成 img；可选宽度是 10–100 的整数百分比（拖拽缩放会写出任意值）。 */
function images(escaped: string, resolve: (sha256: string) => string | null): string {
  if (!resolve) return escaped
  return escaped.replace(/!\[([^\]]*)\]\((attachment:\/\/[0-9a-f]{64})\)(?:\{width=(\d{1,3})%\})?/gi, (whole, alt: string, url: string, width?: string) => {
    const sha = ATTACHMENT_REF.exec(url)?.[1]
    if (!sha) return whole
    const src = resolve(sha.toLowerCase())
    /* 拿不到 data URL 就保留原文：宁可显示一行引用，也不要放一个裂图 */
    if (!src) return whole
    const percent = width ? Math.min(100, Math.max(10, Math.round(Number(width)))) : 0
    const style = percent ? ` style="width:${percent}%;height:auto"` : ''
    return `<img src="${src}" alt="${alt}" loading="lazy"${style} />`
  })
}

function inline(text: string, resolve: (sha256: string) => string | null): string {
  return images(
    text
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>'),
    resolve
  )
}

export function renderMarkdown(
  source: string,
  /** 给定 sha256 返回 data URL；不给就按"图片引用不可用"处理 */
  resolveAttachment?: (sha256: string) => string | null
): string {
  const resolve = resolveAttachment ?? (() => null)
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
      out.push(`<h${level}>${inline(heading[2]!, resolve)}</h${level}>`)
      continue
    }

    const item = /^\s*[-*]\s+(.*)$/.exec(line)
    if (item) {
      if (!listOpen) {
        out.push('<ul>')
        listOpen = true
      }
      out.push(`<li>${inline(item[1]!, resolve)}</li>`)
      continue
    }

    closeList()
    if (line.trim() === '') {
      out.push('')
    } else {
      out.push(`<p>${inline(line, resolve)}</p>`)
    }
  }

  closeList()
  if (inCode) out.push('</code></pre>')
  return out.join('\n')
}
