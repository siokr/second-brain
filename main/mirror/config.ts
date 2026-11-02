/**
 * 镜像配置（S5）：镜像根目录 + 上次同步时间。
 * 根目录可换（用户自选）；没选过就用默认值（本项目下的 记忆库/）。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export interface MirrorConfig {
  root: string
  lastSyncAt: number | null
}

export class MirrorConfigStore {
  private readonly file: string
  private readonly defaultRoot: string
  private cache: MirrorConfig | null = null

  constructor(userDataDir: string, defaultRoot: string) {
    this.file = join(userDataDir, 'mirror-config.json')
    this.defaultRoot = defaultRoot
  }

  async load(): Promise<MirrorConfig> {
    if (this.cache) return this.cache
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw) as Partial<MirrorConfig>
      this.cache = {
        root: typeof parsed.root === 'string' && parsed.root ? parsed.root : this.defaultRoot,
        lastSyncAt: typeof parsed.lastSyncAt === 'number' ? parsed.lastSyncAt : null
      }
    } catch {
      this.cache = { root: this.defaultRoot, lastSyncAt: null }
    }
    return this.cache
  }

  async save(patch: Partial<MirrorConfig>): Promise<MirrorConfig> {
    const current = await this.load()
    const next: MirrorConfig = {
      root: patch.root ?? current.root,
      lastSyncAt: patch.lastSyncAt ?? current.lastSyncAt
    }
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    this.cache = next
    return next
  }
}
