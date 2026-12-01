import { spawnSync } from 'node:child_process'
import { existsSync, rmSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'

export function classifyMutationResult(result, expected) {
  const output = `${result?.stdout ?? ''}${result?.stderr ?? ''}`
  const infra = Boolean(result?.error) || Boolean(result?.signal) || !Number.isInteger(result?.status)
  return {
    output,
    infra,
    caught: !infra && result.status !== 0 && output.includes(expected),
    detail: infra
      ? `INFRA FAIL (${result?.error?.code ?? result?.signal ?? `status ${String(result?.status)}`})`
      : `exit ${result.status}${output.includes(expected) ? `; matched ${expected}` : ''}`
  }
}

export function successfulRun(result, marker) {
  const classified = classifyMutationResult(result, marker)
  return { ...classified, ok: !classified.infra && result.status === 0 && classified.output.includes(marker) }
}

function registeredWorktrees(root, run) {
  const result = run('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`worktree list failed: ${result.stderr || result.error}`)
  return result.stdout.split(/\r?\n/).filter(line => line.startsWith('worktree ')).map(line => resolve(line.slice(9)))
}

export function cleanupMutationWorkspace({ root, workspace, linked, run = spawnSync, removeTree = rmSync }) {
  const failures = []
  if (!workspace) return failures
  if (linked) {
    try { unlinkSync(resolve(workspace, 'node_modules')) } catch (error) { failures.push(`junction unlink: ${error.message}`) }
  }
  let removed = run('git', ['worktree', 'remove', '--force', workspace], { cwd: root, encoding: 'utf8' })
  if (removed.status !== 0 || removed.error || removed.signal) {
    try { if (existsSync(workspace)) removeTree(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) } catch (error) { failures.push(`temp remove before prune: ${error.message}`) }
    removed = run('git', ['worktree', 'remove', '--force', workspace], { cwd: root, encoding: 'utf8' })
    if (existsSync(workspace)) failures.push('physical worktree remains; prune skipped')
    else {
      const pruned = run('git', ['worktree', 'prune'], { cwd: root, encoding: 'utf8' })
      if (pruned.status !== 0 || pruned.error || pruned.signal) failures.push(`worktree prune: ${pruned.error?.message ?? pruned.signal ?? pruned.stderr ?? pruned.status}`)
    }
  }
  try {
    if (registeredWorktrees(root, run).some(path => path === resolve(workspace))) failures.push('worktree registration remains after cleanup')
  } catch (error) { failures.push(error.message) }
  try { if (existsSync(workspace)) removeTree(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) } catch (error) { failures.push(`temp remove: ${error.message}`) }
  return failures
}
