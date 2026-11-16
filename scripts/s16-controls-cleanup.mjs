import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function removeWorkspace(root, workspace) {
  if (dirname(workspace) !== root) throw new Error(`意外的临时目录：${workspace}`)
  rmSync(workspace, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
}

export async function withControlsCleanup(task, cleanup) {
  const errors = []
  async function attempt(action) {
    try {
      await action()
    } catch (error) {
      errors.push(error)
    }
  }

  try {
    await attempt(task)
  } finally {
    for (const action of cleanup) await attempt(action)
  }

  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'S16 控件验收和资源清理遇到多项错误')
}

export async function verifyControlsCleanup(root, check) {
  const stopped = new Error('注入 Electron 停止失败')
  const original = new Error('注入验收失败')
  for (const primary of [null, original]) {
    const workspace = mkdtempSync(join(root, 'verify-s16-cleanup-'))
    writeFileSync(join(workspace, 'fixture'), '')
    try {
      let caught
      try {
        await withControlsCleanup(() => {
          if (primary) throw primary
        }, [
          async () => { throw stopped },
          () => removeWorkspace(root, workspace)
        ])
      } catch (error) {
        caught = error
      }
      const errors = caught instanceof AggregateError ? caught.errors : [caught]
      const expected = primary ? [primary, stopped] : [stopped]
      const label = primary ? '验收和停止均失败仍清理目录并保留两个原始错误' : '停止失败仍清理目录并保留原始错误'
      check(label, !existsSync(workspace) && errors.length === expected.length &&
        errors.every((error, index) => error === expected[index]))
    } finally {
      removeWorkspace(root, workspace)
    }
  }
}
