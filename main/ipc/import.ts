/**
 * 批量导入的 IPC（S7）。
 *
 * 流程拆成「选文件 → 建任务 → 逐条处理 → 确认入库」四步，
 * 每一步都落盘，所以中途关掉应用也能接着来。
 */
import { BrowserWindow, dialog, ipcMain } from 'electron'
import type {
  ConfirmImportPayload,
  ConfirmImportResult,
  ImportJob,
  PrepareImportPayload,
  ProcessImportPayload
} from '../../shared/import'
import type { Repositories } from '../repos'
import type { AiConfigStore } from '../ai/config'
import { createChatClient, type ChatClient } from '../ai/client'
import { buildJob, confirmItems, processItem, type ImportDeps } from '../import/process'
import type { ImportStore } from '../import/store'

export interface ImportIpcOptions {
  getRepos: () => Repositories | null
  store: AiConfigStore
  jobStore: ImportStore
  attachmentsRoot: string
  createClient?: (config: { provider: 'deepseek' | 'openai'; baseUrl: string; model: string }, apiKey: string) => ChatClient
}

export function registerImportIpc(options: ImportIpcOptions): void {
  const { getRepos, store, jobStore, attachmentsRoot } = options
  const makeClient = options.createClient ?? ((config, key) => createChatClient(config, key))

  const repos = (): Repositories => {
    const current = getRepos()
    if (!current) throw new Error('数据库未就绪，看看主进程日志里的 [db] 报错')
    return current
  }

  async function depsFor(job: ImportJob): Promise<ImportDeps> {
    const status = await store.status()
    if (!status.keyConfigured) throw new Error('还没有配置 API key，去设置里填')
    const apiKey = await store.readApiKey()
    return {
      repos: repos(),
      attachmentsRoot,
      client: makeClient({ provider: status.provider, baseUrl: status.baseUrl, model: status.model }, apiKey),
      roleId: job.roleId
    }
  }

  ipcMain.handle('import:pick', async () => {
    const parent = BrowserWindow.getFocusedWindow() ?? undefined
    const result = await dialog.showOpenDialog(parent as BrowserWindow, {
      title: '选择要导入的文件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '支持的文件', extensions: ['txt', 'md', 'markdown', 'json', 'png', 'jpg', 'jpeg'] },
        { name: '全部文件', extensions: ['*'] }
      ]
    })
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle('import:prepare', async (_event, payload: PrepareImportPayload): Promise<ImportJob> => {
    const paths = Array.isArray(payload?.paths) ? payload.paths.filter((item) => typeof item === 'string') : []
    if (paths.length === 0) throw new Error('没有选中文件')
    const roleId = typeof payload?.roleId === 'string' ? payload.roleId : ''
    if (!roleId) throw new Error('先选一个角色')

    const job = buildJob({
      id: `job-${Date.now()}`,
      paths: paths.slice(0, 200),
      roleId,
      branchId: payload?.branchId ?? null
    })
    await jobStore.save(job)
    return job
  })

  ipcMain.handle('import:process', async (_event, payload: ProcessImportPayload): Promise<ImportJob> => {
    const job = await jobStore.load()
    if (!job || job.id !== payload?.jobId) throw new Error('导入任务已失效，请重新选择文件')
    const itemId = typeof payload?.itemId === 'string' ? payload.itemId : ''
    if (!itemId) throw new Error('缺少要处理的文件')

    const next = await processItem(await depsFor(job), job, itemId)
    await jobStore.save(next)
    return next
  })

  // 串行化：连点两次「确认入库」时，第二次会读到第一次落盘后的状态，不会重复建条目
  let confirmQueue: Promise<unknown> = Promise.resolve()

  ipcMain.handle('import:confirm', async (_event, payload: ConfirmImportPayload): Promise<ConfirmImportResult> => {
    const task = async (): Promise<ConfirmImportResult> => {
      const job = await jobStore.load()
      if (!job || job.id !== payload?.jobId) throw new Error('导入任务已失效，请重新选择文件')
      const itemIds = Array.isArray(payload?.itemIds) ? payload.itemIds : []

      const { created, failed } = await confirmItems(await depsFor(job), job, itemIds)
      await jobStore.save(job)

      // 全部处理完就清掉任务文件，下次打开不再提示继续
      if (job.items.every((item) => item.status === 'imported' || item.status === 'failed')) {
        await jobStore.clear()
      }

      return { created, failed, job }
    }

    const next = confirmQueue.then(task, task)
    confirmQueue = next.catch(() => undefined)
    return next
  })

  ipcMain.handle('import:current', (): Promise<ImportJob | null> => jobStore.load())

  ipcMain.handle('import:clear', async () => {
    await jobStore.clear()
  })
}
