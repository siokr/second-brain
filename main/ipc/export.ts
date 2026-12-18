/**
 * 导出 IPC（S9）。
 *
 * ## 写文件的位置
 *
 * 用系统「另存为」对话框，让用户自己选。**不默认写到 userData**：
 * 那是保险库的目录，明文导出文件混进去会破坏「这一整个目录是受保护的」这个直觉。
 *
 * ## 返回路径而不是文件内容
 *
 * 文件内容不过桥（D29：载荷要可结构化克隆，大文件会撑爆 IPC）。
 * 主进程写盘，渲染进程只拿到「写到哪了、多大、完整吗」。
 */
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { IPC, type ExportPayload, type ExportResult, type VaultFailure } from '../../shared/ipc'
import { describeVaultError, VaultError } from '../crypto/errors'
import { collectExport, type CollectOptions } from '../export/collect'
import { renderMarkdown } from '../export/markdown'
import { renderJson } from '../export/json'
import { createVaultPackage } from '../export/vault-package'
import { buildPhoneBundle } from '../mobile/phone-bundle'
import { renderPhonePackage } from '../mobile/phone-page'
import type { MigrationContext } from './vault'

export interface ExportIpcOptions {
  getContext: () => (MigrationContext & { unlocked: boolean }) | null
}

function fail(err: unknown): VaultFailure {
  const described = describeVaultError(err)
  return {
    ok: false,
    code: err instanceof VaultError ? err.code : 'INTERNAL',
    message: described.message,
    hint: described.hint
  }
}

/** 默认文件名：带上时间，避免覆盖上一次的导出 */
function defaultFileName(format: ExportPayload['format'], at: number): string {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
  switch (format) {
    case 'markdown':
      return `second-brain-${stamp}.md`
    case 'json':
      return `second-brain-${stamp}.json`
    case 'vault':
      return `second-brain-${stamp}.vault`
    /* 手机只读包：一个可以在手机浏览器直接打开的 HTML（S25B） */
    case 'phone':
      return `second-brain-phone-${stamp}.html`
  }
}

export function registerExportIpc(options: ExportIpcOptions): void {
  ipcMain.handle(IPC.EXPORT_DATA, async (_e, payload: ExportPayload) => {
    const ctx = options.getContext()
    if (!ctx) return fail(new VaultError('NO_KEY', '数据库还没准备好，请稍后重试。'))

    /* 包密码长度检查放在 IPC 层：渲染进程的按钮 disabled 只是好意提醒，
     * 真正的约束必须在这一层——否则任何绕过界面的调用都能传空密码。 */
    if (payload.format === 'vault') {
      const pw = (payload.packagePassword ?? '').trim()
      if (pw.length < 8) {
        return {
          ok: false as const,
          code: 'BAD_PASSWORD',
          message: '加密包密码至少 8 位。',
          hint: '这个密码是用来保护整个导出文件的，太短等于没加密。'
        }
      }
    }

    try {
      const suggested = defaultFileName(payload.format, Date.now())
      const parent = BrowserWindow.getFocusedWindow() ?? undefined
      const picked = await dialog.showSaveDialog(parent as BrowserWindow, {
        title: '导出到文件',
        defaultPath: suggested,
        filters:
          payload.format === 'markdown'
            ? [{ name: 'Markdown', extensions: ['md'] }]
            : payload.format === 'json'
              ? [{ name: 'JSON', extensions: ['json'] }]
              : payload.format === 'vault'
                ? [{ name: 'Second Brain 加密包', extensions: ['vault'] }]
                : [{ name: '手机只读网页', extensions: ['html'] }]
      })

      if (picked.canceled || !picked.filePath) {
        return {
          ok: false as const,
          code: 'INTERNAL',
          message: '已取消导出。',
          hint: '没有写出任何文件。'
        }
      }

      // 保存对话框期间可能发生重锁、编辑或删除。确认路径后才读取一次当前快照。
      const current = options.getContext()
      if (!current || current.repos !== ctx.repos) return fail(new Error('数据库已切换，请重新导出。'))
      const source = { repos: current.repos, appVersion: '0.1.0' }
      let content: string
      let hasSkipped: boolean
      let entryCount: number
      if (payload.format === 'phone') {
        const phone = buildPhoneBundle(source)
        content = renderPhonePackage(phone)
        hasSkipped = phone.hasHidden
        entryCount = phone.entries.length
      } else {
        const bundle = collectExport({
          ...source, vaultLocked: !current.unlocked, scope: payload.scope as CollectOptions['scope']
        })
        hasSkipped = bundle.branches.some((branch) => branch.hasSkipped)
        entryCount = bundle.entries.length
        if (payload.format === 'vault') {
          content = await createVaultPackage({ password: payload.packagePassword as string, bundle })
        } else if (payload.format === 'json') content = renderJson(bundle)
        else if (payload.format === 'markdown') content = renderMarkdown(bundle)
        else throw new Error('不支持的导出格式。')
      }
      await writeFile(picked.filePath, content, 'utf8')

      const result: ExportResult = {
        ok: true,
        path: picked.filePath,
        fileName: basename(picked.filePath) || join(picked.filePath),
        bytes: Buffer.byteLength(content, 'utf8'),
        entries: entryCount,
        complete: !hasSkipped,
        message: buildMessage(payload.format, entryCount, hasSkipped),
        incompleteReason: payload.format === 'phone' && hasSkipped
          ? '仅包含可读取的公开和可共享条目。解锁保险库不会扩大手机包范围。'
          : buildReason(hasSkipped)
      }
      return result
    } catch (err) {
      return fail(err)
    }
  })
}

function buildMessage(format: ExportPayload['format'], entries: number, hasSkipped: boolean): string {
  const name =
    format === 'markdown' ? 'Markdown' : format === 'json' ? 'JSON' : format === 'vault' ? '加密包' : '手机只读包'
  const base = `已导出 ${entries} 条（${name}）`
  if (format === 'phone') return base
  return hasSkipped ? `${base}，但没有导全，有内容未导出。` : `${base}，内容完整。`
}

/**
 * 不完整的具体原因。**不报条数、不报是哪些条目**（D51）。
 * 保险库锁定与内容损坏给同一句话：对用户来说下一步都一样——解锁后重导。
 */
function buildReason(hasSkipped: boolean): string {
  if (!hasSkipped) return ''
  return (
    '有内容因为保险库锁定或内容读不出来而没有被导出，解锁后重新导出才能拿到。' +
    '具体缺了多少条这里不作说明。'
  )
}
