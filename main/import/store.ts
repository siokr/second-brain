/**
 * 导入任务的持久化（S7 断点续传）。
 * 状态放 <userData>/import-job.json：不进数据库（不需要迁移），删掉即重置。
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ImportJob } from '../../shared/import'

export interface ImportStore {
  load(): Promise<ImportJob | null>
  save(job: ImportJob): Promise<void>
  clear(): Promise<void>
}

export function createImportStore(file: string): ImportStore {
  return {
    async load() {
      try {
        const raw = await readFile(file, 'utf8')
        const parsed = JSON.parse(raw) as ImportJob
        if (!parsed || !Array.isArray(parsed.items)) return null
        return parsed
      } catch {
        return null
      }
    },

    async save(job) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, `${JSON.stringify(job, null, 2)}\n`, 'utf8')
    },

    async clear() {
      await rm(file, { force: true })
    }
  }
}
