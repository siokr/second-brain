import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('..', import.meta.url))
const files = {
  data: fileURLToPath(new URL('../main/ipc/data.ts', import.meta.url)),
  batch: fileURLToPath(new URL('../main/repos/entry-batch.ts', import.meta.url))
}
const original = {
  data: readFileSync(files.data, 'utf8'),
  batch: readFileSync(files.batch, 'utf8')
}
const run = (args) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 120000 })
const verify = () => {
  const compile = run(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'])
  if (compile.status !== 0) throw new Error(`tsc failed: ${compile.stderr || compile.stdout}`)
  return run(['scripts/verify-s23b-list-ipc.mjs'])
}

const mutations = [
  {
    name: 'entries list visibleOnly argument',
    file: 'data',
    before: "r.entries.listByBranch(id, { limit: 100, visibleOnly: locked })",
    after: "r.entries.listByBranch(id, { limit: 100, visibleOnly: false })"
  },
  {
    name: 'entries list hasLocked flag',
    file: 'data',
    before: 'hasLocked: locked && r.entries.countByBranch(id) > r.entries.countByBranch(id, true)',
    after: 'hasLocked: false'
  },
  {
    name: 'entry-batch list SQL filter',
    file: 'batch',
    before: "      WHERE primary_branch_id = :branchId AND deleted_at IS NULL\n        AND (:visibleOnly = 0 OR security IN ('public', 'shared'))\n      ORDER BY created_at DESC, id ASC",
    after: "      WHERE primary_branch_id = :branchId AND deleted_at IS NULL\n        AND (:visibleOnly = 0 OR :visibleOnly = 1)\n      ORDER BY created_at DESC, id ASC"
  },
  {
    name: 'entry-batch count SQL filter',
    file: 'batch',
    before: "      WHERE primary_branch_id = :branchId AND deleted_at IS NULL\n        AND (:visibleOnly = 0 OR security IN ('public', 'shared'))`\n  ).get<{ n: number }>({ branchId, visibleOnly: visibleOnly ? 1 : 0 })",
    after: "      WHERE primary_branch_id = :branchId AND deleted_at IS NULL\n        AND (:visibleOnly = 0 OR :visibleOnly = 1)`\n  ).get<{ n: number }>({ branchId, visibleOnly: visibleOnly ? 1 : 0 })"
  },
  {
    name: 'refs-by-branch sensitive item filter',
    file: 'data',
    before: '      if (locked && isSensitiveLevel(entry.security)) {\n        hasLocked = true\n        return []\n      }',
    after: '      if (locked && isSensitiveLevel(entry.security)) {\n        hasLocked = true\n        return [{ refId: ref.id, weight: ref.weight, note: ref.note, entry }]\n      }'
  },
  {
    name: 'refs-by-branch hasLocked flag',
    file: 'data',
    before: 'hasLocked = true',
    after: 'hasLocked = false'
  },
  {
    name: 'history list entry guard',
    file: 'data',
    before: "  ipcMain.handle(IPC.ENTRIES_HISTORY_LIST, (_event, entryId: string) => {\n    const id = text(entryId, 'entryId', 64)\n    requireReadableEntry(id)\n    return repos().entries.listHistory(id)",
    after: "  ipcMain.handle(IPC.ENTRIES_HISTORY_LIST, (_event, entryId: string) => {\n    const id = text(entryId, 'entryId', 64)\n    return repos().entries.listHistory(id)"
  },
  {
    name: 'history restore entry guard',
    file: 'data',
    before: "    requireReadableEntry(text(entryId, 'entryId', 64))\n    return repos().entries.restoreHistory(",
    after: "    return repos().entries.restoreHistory("
  },
  {
    name: 'attachments list entry guard',
    file: 'data',
    before: "  ipcMain.handle(IPC.ATTACHMENTS_LIST, (_event, entryId: string) => {\n    const id = text(entryId, 'entryId', 64)\n    requireReadableEntry(id)\n    return repos().attachments.listByEntry(id)",
    after: "  ipcMain.handle(IPC.ATTACHMENTS_LIST, (_event, entryId: string) => {\n    const id = text(entryId, 'entryId', 64)\n    return repos().attachments.listByEntry(id)"
  },
  {
    name: 'attachment bytes lock guard',
    file: 'data',
    before: '    if (isVaultLocked() && !repos().attachments.listBySha(value).some((item) => canReadEntry(item.entryId))) {',
    after: '    if (false) {'
  },
  {
    name: 'attachment add entry guard',
    file: 'data',
    before: "    requireReadableEntry(entryId)\n    const filename = text(payload?.filename, '文件名', 200)",
    after: "    const filename = text(payload?.filename, '文件名', 200)"
  },
  {
    name: 'touchVisit entry guard',
    file: 'data',
    before: "    if (target === 'entry') requireReadableEntry(text(id, 'targetId', 64))\n    repos().weights.touchVisit(target, text(id, 'targetId', 64))",
    after: "    repos().weights.touchVisit(target, text(id, 'targetId', 64))"
  },
  {
    name: 'refs add entry guard',
    file: 'data',
    before: "    requireReadableEntry(text(payload?.entryId, 'entryId', 64))\n    const weight = payload?.weightManual",
    after: "    const weight = payload?.weightManual"
  },
  {
    name: 'refs list entry guard',
    file: 'data',
    before: "  ipcMain.handle(IPC.REFS_LIST, (_event, entryId: string) => {\n    requireReadableEntry(text(entryId, 'entryId', 64))\n    return repos()",
    after: "  ipcMain.handle(IPC.REFS_LIST, (_event, entryId: string) => {\n    return repos()"
  },
  {
    name: 'refs remove entry guard',
    file: 'data',
    before: "    requireReadableRef(text(refId, 'refId', 64))\n    repos().refs.softDelete(text(refId, 'refId', 64))",
    after: "    repos().refs.softDelete(text(refId, 'refId', 64))"
  },
  {
    name: 'refs setWeight entry guard',
    file: 'data',
    before: "    requireReadableRef(text(payload?.refId, 'refId', 64))\n    const weight = payload?.weightManual",
    after: "    const weight = payload?.weightManual"
  },
  {
    name: 'entry update guard',
    file: 'data',
    before: "    requireReadableEntry(text(payload?.entryId, 'entryId', 64))\n    return repos().entries.update(",
    after: "    return repos().entries.update("
  },
  {
    name: 'entry remove guard',
    file: 'data',
    before: "    requireReadableEntry(text(entryId, 'entryId', 64))\n    repos().entries.softDelete(",
    after: "    repos().entries.softDelete("
  }
]

let caught = 0
try {
  for (const mutation of mutations) {
    const source = original[mutation.file]
    const occurrences = source.split(mutation.before).length - 1
    assert.equal(occurrences, 1, `${mutation.name}: target must occur exactly once, found ${occurrences}`)
    const mutated = source.replace(mutation.before, mutation.after)
    assert.notEqual(mutated, source, `${mutation.name}: mutation must change the source`)
    writeFileSync(files[mutation.file], mutated)
    try {
      const result = verify()
      assert.notEqual(result.status, 0, `${mutation.name}: restored old behavior unexpectedly passed`)
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.match(output, /AssertionError/, `${mutation.name}: failure must be an AssertionError, got: ${output.slice(-1200)}`)
      caught += 1
      console.log(`PASS mutation ${mutation.name}: restored old behavior fails the IPC assertion`)
    } finally {
      writeFileSync(files[mutation.file], original[mutation.file])
    }
  }
} finally {
  for (const [key, file] of Object.entries(files)) writeFileSync(file, original[key])
}
for (const [key, file] of Object.entries(files)) assert.equal(readFileSync(file, 'utf8'), original[key], `${key}: source was not restored`)
const green = verify()
assert.equal(green.status, 0, `restored code failed: ${green.stderr || green.stdout}`)
console.log(`PASS restored code: IPC assertion green (${caught}/${mutations.length} mutations caught)`)
