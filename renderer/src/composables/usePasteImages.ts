/**
 * 粘贴图片的落地逻辑（#12）。
 *
 * ## 为什么从 App.vue 拆出来
 *
 * 这段是"存附件 → 拼标记 → 插进正文 → 预取渲染"一条完整的小流程，
 * 和分支/条目/角色那些状态没关系，只是调 bridge 和改 draft。
 * App.vue 已经 37KB（上限 35KB），这部分搬出来既过了门槛，也更好读。
 *
 * ## 依赖为什么用注入而不是 import
 *
 * 它要读写 draft、attachments、currentEntryId 和 run() —— 都是 App 的**响应式状态**。
 * 直接 import 会绕成环形依赖（composable 再 import App 的实例不现实），
 * 所以让 App 把"拿状态、改状态"的函数传进来。这样这一层是纯逻辑，能单独测。
 */
import { attachmentMarkup, pastedImageName, resolveAttachments } from '../lib/clipboard-images'
import type { Attachment } from '@shared/domain'

export interface PasteDeps {
  /** 当前条目 id；没保存时返回 null */
  currentEntryId: () => string | null
  /** 当前正文 */
  bodyMd: () => string
  /** 写回正文 */
  setBodyMd: (value: string) => void
  /** 当前条目的附件列表（用来查 mime） */
  attachments: () => Attachment[]
  /** 刷新附件列表 */
  reloadAttachments: (entryId: string) => Promise<void>
  /** 统一的"跑一个可能失败的任务并弹错误"包装 */
  run: <T>(task: () => Promise<T>) => Promise<T | null>
  /** 报错文案（未保存条目时用） */
  setError: (message: string) => void
}

export interface PasteResult {
  /** 存了几个附件 */
  stored: number
  /** 实际插进正文的标记行数 */
  inserted: number
}

export function usePasteImages(deps: PasteDeps) {
  /** 附件 sha256 → MIME。库里存了 mime，查不到就当二进制 */
  function mimeOf(sha256: string): string {
    const found = deps.attachments().find((item) => item.sha256 === sha256)
    return found?.mime ?? 'application/octet-stream'
  }

  /**
   * 预取正文里引用的附件。
   *
   * 渲染是同步纯函数、读附件是异步 IPC —— 所以"先读进缓存、再渲染"。
   * 切换条目、保存后都要调一次，否则预览里的图片是空的。
   */
  async function prefetch(bodyMd: string): Promise<void> {
    if (!bodyMd.includes('attachment://')) return
    await resolveAttachments(bodyMd, mimeOf).catch(() => {
      /* 读不到就退回显示原始引用文字，不打断编辑 */
    })
  }

  /**
   * 粘贴：**先存附件拿到 sha256，再改正文**。
   *
   * 顺序反过来（先插标记再存附件）的话，一旦存附件失败，
   * 正文里就多出一行指向不存在附件的引用 —— 用户看到裂图还不知道为什么。
   */
  async function paste(payload: { files: File[]; at: number }): Promise<PasteResult> {
    const target = deps.currentEntryId()
    if (!target) {
      deps.setError('先保存条目，粘贴的图片才有地方放')
      return { stored: 0, inserted: 0 }
    }

    const marks: string[] = []
    await deps.run(async () => {
      const now = Date.now()
      for (const [index, file] of payload.files.entries()) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const result = await window.bridge.addAttachment({
          entryId: target,
          filename: pastedImageName(now, index),
          mime: file.type || null,
          bytes
        })
        marks.push(attachmentMarkup(result.attachment.sha256))
      }
      await deps.reloadAttachments(target)
    })

    if (!marks.length) return { stored: 0, inserted: 0 }

    /* 插在光标处；前后补空行，避免和相邻正文粘成一行 */
    const body = deps.bodyMd()
    const before = body.slice(0, payload.at)
    const after = body.slice(payload.at)
    const block = marks.join('\n')
    const head = before.endsWith('\n') || !before ? '' : '\n\n'
    const tail = after.startsWith('\n') || !after ? '\n' : '\n\n'
    deps.setBodyMd(`${before}${head}${block}${tail}${after}`)

    /* 预取刚插进去的这几张，让预览立即可见 */
    await prefetch(deps.bodyMd())
    return { stored: marks.length, inserted: marks.length }
  }

  /**
   * 从文件选择器 / 拖拽加附件。和粘贴的唯一区别是"文件从哪来"，
   * 落盘那一步完全一样（同一个 addAttachment、同一次刷新）。
   */
  async function attach(files: FileList | File[]): Promise<PasteResult> {
    const target = deps.currentEntryId()
    if (!target) {
      deps.setError('先把条目保存下来，附件才有地方挂')
      return { stored: 0, inserted: 0 }
    }
    let stored = 0
    await deps.run(async () => {
      for (const file of Array.from(files)) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        await window.bridge.addAttachment({
          entryId: target,
          filename: file.name,
          mime: file.type || null,
          bytes
        })
        stored += 1
      }
      await deps.reloadAttachments(target)
    })
    return { stored, inserted: 0 }
  }

  return { paste, attach, prefetch, mimeOf }
}
