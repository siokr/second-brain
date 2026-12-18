import type { Database } from '../db/database'
import { createRoleRepo, type RoleRepo } from './roles'
import { createBranchRepo, type BranchRepo } from './branches'
import { createTemplateRepo, type TemplateRepo } from './templates'
import { createEntryRepo, type EntryRepo } from './entries'
import { createRefRepo, type RefRepo } from './refs'
import { createAttachmentRepo, type AttachmentRepo } from './attachments'
import { createWeightRepo, type WeightRepo } from './weights'
import type { EntryFieldCrypto } from './crypto'
import { createGraphPreferencesRepository, type GraphPreferencesRepository } from './graph-preferences'
import { createStatsRepo, type StatsRepo } from './stats'

export interface Repositories {
  roles: RoleRepo
  branches: BranchRepo
  templates: TemplateRepo
  entries: EntryRepo
  refs: RefRepo
  attachments: AttachmentRepo
  weights: WeightRepo
  graphPreferences: GraphPreferencesRepository
  stats: StatsRepo
}

export interface CreateRepositoriesOptions {
  now?: () => number
  /** 不传 = 不加密（S1～S7 的既有行为）。主进程传入一个懒适配器 */
  crypto?: EntryFieldCrypto
}

export function createRepositories(db: Database, options?: CreateRepositoriesOptions): Repositories {
  const now = options?.now ?? Date.now
  const weights = createWeightRepo(db, now)

  return {
    roles: createRoleRepo(db, now),
    branches: createBranchRepo(db, now),
    templates: createTemplateRepo(db, now),
    entries: createEntryRepo(db, now, weights, options?.crypto),
    refs: createRefRepo(db, now, weights),
    attachments: createAttachmentRepo(db, now),
    weights,
    graphPreferences: createGraphPreferencesRepository(db, now),
    stats: createStatsRepo(db)
  }
}

export type { RoleRepo } from './roles'
export type { EntryFieldCrypto } from './crypto'
export type { BranchRepo } from './branches'
export type { TemplateRepo } from './templates'
export type { EntryRepo } from './entries'
export type { RefRepo, RefWithWeight } from './refs'
export type { AttachmentRepo } from './attachments'
export type { WeightRepo } from './weights'
export type { GraphPreferencesRepository, GraphPosition, GraphPositionInput, GraphLayoutKey } from './graph-preferences'
export type { StatsRepo } from './stats'
