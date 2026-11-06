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
      const bundle = collectExport({
        repos: ctx.repos,
        vaultLocked: !ctx.unlocked,
        scope: payload.scope as CollectOptions['scope'],
        appVersion: '0.1.0'
      })

      let content: string
      if (payload.format === 'vault') {
        content = await createVaultPackage({
          password: payload.packagePassword as string,
          bundle
        })
      } else if (payload.format === 'json') {
        content = renderJson(bundle)
      } else {
        content = renderMarkdown(bundle)
      }

      const at = bundle.at
      const suggested = defaultFileName(payload.format, at)
      const parent = BrowserWindow.getFocusedWindow() ?? undefined
      const picked = await dialog.showSaveDialog(parent as BrowserWindow, {
        title: '导出到文件',
        defaultPath: suggested,
        filters:
          payload.format === 'markdown'
            ? [{ name: 'Markdown', extensions: ['md'] }]
            : payload.format === 'json'
              ? [{ name: 'JSON', extensions: ['json'] }]
              : [{ name: 'Second Brain 加密包', extensions: ['vault'] }]
      })

      if (picked.canceled || !picked.filePath) {
        return {
          ok: false as const,
          code: 'INTERNAL',
          message: '已取消导出。',
          hint: '没有写出任何文件。'
        }
      }

      await writeFile(picked.filePath, content, 'utf8')

      /* 完整性：skipped 非空就是不完整。原因要分开写，
       * 「锁定」和「内容损坏」对用户意味着完全不同的下一步。 */
      const lockedCount = bundle.skipped.filter((s) => s.reason === 'locked').length
      const brokenCount = bundle.skipped.filter((s) => s.reason === 'unreadable').length

      const result: ExportResult = {
        ok: true,
        path: picked.filePath,
        fileName: basename(picked.filePath) || join(picked.filePath),
        bytes: Buffer.byteLength(content, 'utf8'),
        entries: bundle.entries.length,
        skipped: bundle.skipped.length,
        complete: bundle.skipped.length === 0,
        message: buildMessage(payload.format, bundle.entries.length, bundle.skipped.length),
        incompleteReason: buildReason(lockedCount, brokenCount)
      }
      return result
    } catch (err) {
      return fail(err)
    }
  })
}

function buildMessage(format: ExportPayload['format'], entries: number, skipped: number): string {
  const name = format === 'markdown' ? 'Markdown' : format === 'json' ? 'JSON' : '加密包'
  const base = `已导出 ${entries} 条（${name}）`
  return skipped > 0 ? `${base}，另有 ${skipped} 条未导出。` : `${base}，内容完整。`
}

function buildReason(locked: number, broken: number): string {
  const parts: string[] = []
  if (locked > 0) {
    parts.push(`${locked} 条因为保险库锁定没有导出，解锁后重新导出才能拿到`)
  }
  if (broken > 0) {
    parts.push(`${broken} 条虽然解锁了但读不出来（内容可能已损坏），已跳过`)
  }
  return parts.join('；')
}
