/**
 * 粘贴图片（#12）。
 *
 * ## 为什么要单独一个文件
 *
 * 三件事：从剪贴板取出图片、给它起个名字、把 sha256 换成能渲染的 data URL。
 * 都是纯逻辑（除了调用 bridge），塞进 App.vue 会让那个文件继续胖下去，
 * 而这部分完全可以单独想清楚再做。
 *
 * ## 为什么读出来的字节要转成 data URL
 *
 * 渲染器（markdown.ts）输出的是 HTML 字符串，`<img src>` 只认 http(s) / data / blob；
 * `file://` 会引入"任意本地路径可加载"的口子，而 `attachment://` 是不存在的协议。
 * 所以把字节转成 data URL 内联 —— 图片在本地库里，不需要联网，也不经过任何协议。
 *
 * ## 为什么缓存
 *
 * 同一张图在正文里可能出现多次，每渲染一次就 IPC 读一遍盘很浪费；
 * 而附件是**内容寻址**的（sha256 唯一对应一份字节），缓存天然安全：
 * 同一 sha256 的内容永远不会变。
 */
import { ref } from 'vue'
import { collectAttachmentRefs } from './markdown'

/** sha256 → data URL。内容寻址意味着这个映射天然不可变 */
const cache = new Map<string, string>()

/**
 * 缓存版本号（#12）。
 *
 * 为什么需要：渲染用的是 computed，而缓存是个普通 Map ——
 * 缓存里加了东西，computed 完全不知道，预览里的图片就会一直不出现。
 * 这个 ref 在每次写入缓存后 +1，渲染时读它一眼，就形成了依赖。
 */
export const attachmentCacheVersion = ref(0)

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  /* 渲染进程里没有 Buffer，用 base64 手动编码 */
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return `data:${mime};base64,${btoa(binary)}`
}

/**
 * 预取一段正文里所有附件引用的 data URL，返回**同步解析函数**。
 *
 * 为什么要先预取：渲染是同步的（`renderMarkdown` 是纯函数），
 * 而读附件是异步 IPC。所以先把要用的都读进缓存，再用同步函数渲染。
 */
export async function resolveAttachments(source: string, mimeFor: (sha256: string) => string): Promise<void> {
  const missing = collectAttachmentRefs(source).filter((sha) => !cache.has(sha))
  if (!missing.length) return

  await Promise.all(
    missing.map(async (sha) => {
      try {
        const bytes = await window.bridge.readAttachment(sha)
        if (bytes && bytes.byteLength) {
          cache.set(sha, bytesToDataUrl(new Uint8Array(bytes), mimeFor(sha)))
        }
      } catch {
        /* 读不到就跳过：渲染器会保留原始引用文字，不会放裂图 */
      }
    })
  )
  /* 有新内容进缓存 → 通知渲染层重新算一次 */
  attachmentCacheVersion.value += 1
}

/** 渲染时用的同步查询；没缓存到就是 null（渲染器会退回原文） */
export function lookupAttachment(sha256: string): string | null {
  return cache.get(sha256) ?? null
}

/** 给粘贴进来的图片起名：pasted-<时间>-<序号>.png */
export function pastedImageName(at: number, index: number): string {
  const stamp = new Date(at).toISOString().slice(0, 19).replace(/[-:T]/g, '')
  return `pasted-${stamp}-${index + 1}.png`
}

/**
 * 从 `paste` 事件里取出图片文件。
 *
 * 剪贴板里可能同时有文字和图片（比如从浏览器复制的一段带图内容）。
 * 这里只挑图片：取到图片就当"粘贴图片"处理，把文字让给浏览器默认行为，
 * 否则会出现"粘一次、图片和文字都进来"的诡异结果。
 */
export function imageFilesFrom(data: DataTransfer | null): File[] {
  if (!data) return []
  const out: File[] = []
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file') continue
    if (!item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (file) out.push(file)
  }
  /* 某些来源（Word、截图工具）把图片直接放在 files 里，items 里没有 */
  if (!out.length) {
    for (const file of Array.from(data.files ?? [])) {
      if (file.type.startsWith('image/')) out.push(file)
    }
  }
  return out
}

/** 生成插入正文的那行标记 */
export function attachmentMarkup(sha256: string, alt = ''): string {
  return `![${alt}](attachment://${sha256})`
}
