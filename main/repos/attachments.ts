import type { Attachment } from '../../shared/domain'
import type { Database } from '../db/database'
import { camelizeAll } from '../db/rows'
import { randomUUID } from 'node:crypto'

export interface CreateAttachmentInput {
  entryId: string
  sha256: string
  filename: string
  mime?: string | null
  size: number
  parsed?: boolean
}

export interface AttachmentRepo {
  /** 内容寻址：同一 sha256 在同一 entry 下只登记一次，重复登记直接返回已有记录 */
  add(input: CreateAttachmentInput): Attachment
  listByEntry(entryId: string): Attachment[]
  listBySha(sha256: string): Attachment[]
  markParsed(id: string, parsed: boolean): void
  softDelete(id: string): void
}

function toAttachment(row: Record<string, unknown> | undefined): Attachment | null {
  if (!row) return null
  const mapped = camelizeAll<Attachment>([row])[0]!
  return { ...mapped, parsed: Boolean(mapped.parsed) }
}

export function createAttachmentRepo(db: Database, now: () => number): AttachmentRepo {
  return {
    add(input) {
      const existing = db
        .prepare(
          'SELECT * FROM attachment WHERE entry_id = :entryId AND sha256 = :sha256 AND deleted_at IS NULL LIMIT 1'
        )
        .get({ entryId: input.entryId, sha256: input.sha256 })
      const found = toAttachment(existing)
      if (found) return found

      const id = randomUUID()
      const ts = now()
      db.prepare(
        `INSERT INTO attachment (id, entry_id, sha256, filename, mime, size, parsed, created_at, updated_at)
         VALUES (:id, :entryId, :sha256, :filename, :mime, :size, :parsed, :ts, :ts)`
      ).run({
        id,
        entryId: input.entryId,
        sha256: input.sha256,
        filename: input.filename,
        mime: input.mime ?? null,
        size: input.size,
        parsed: input.parsed ? 1 : 0,
        ts
      })
      return toAttachment(db.prepare('SELECT * FROM attachment WHERE id = :id').get({ id })) as Attachment
    },

    listByEntry(entryId) {
      return camelizeAll<Attachment>(
        db
          .prepare('SELECT * FROM attachment WHERE entry_id = :entryId AND deleted_at IS NULL ORDER BY created_at ASC')
          .all({ entryId })
      ).map((row) => ({ ...row, parsed: Boolean(row.parsed) }))
    },

    listBySha(sha256) {
      return camelizeAll<Attachment>(
        db.prepare('SELECT * FROM attachment WHERE sha256 = :sha256 AND deleted_at IS NULL').all({ sha256 })
      ).map((row) => ({ ...row, parsed: Boolean(row.parsed) }))
    },

    markParsed(id, parsed) {
      db.prepare('UPDATE attachment SET parsed = :parsed, updated_at = :ts WHERE id = :id').run({
        id,
        parsed: parsed ? 1 : 0,
        ts: now()
      })
    },

    softDelete(id) {
      const ts = now()
      db.prepare(
        'UPDATE attachment SET deleted_at = :ts, updated_at = :ts WHERE id = :id AND deleted_at IS NULL'
      ).run({ id, ts })
    }
  }
}
