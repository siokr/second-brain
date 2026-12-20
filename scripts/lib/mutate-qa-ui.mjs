import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

export function mutateQaUi(stage, labels) {
  const prefix = stage.toUpperCase()
  mkdirSync(resolve('tmp'), { recursive: true })
  const snapshot = mkdtempSync(resolve('tmp', stage + '-snapshot-'))
  function run(label) {
    const child = spawnSync(process.execPath, ['scripts/verify-' + stage + '.mjs', label || '', snapshot], {
      encoding: 'utf8', timeout: 60000, windowsHide: true
    })
    if (child.error) throw child.error
    if (!label) {
      assert.equal(child.status, 0, child.stderr)
      assert.ok(child.stdout.includes('PASS ' + prefix + ' Electron'))
      console.log(child.stdout.trim())
      return
    }
    assert.equal(child.status, 1, label + ' must fail')
    const match = /AssertionError \[ERR_ASSERTION\]: CHECK_(\w+)/.exec(child.stderr)
    assert.equal(match?.[1], prefix + "_" + label, child.stderr.slice(-1500))
    console.log('RED', label)
  }

  try {
    // 基线和所有变异使用同一批字节，避免后续构建覆盖 out/。
    for (const part of ['main', 'renderer', 'preload']) {
      cpSync(join('out', part), join(snapshot, part), { recursive: true })
    }
    run()
    for (const label of labels) run(label)
    run()
  } finally {
    rmSync(snapshot, { recursive: true, force: true })
  }
  console.log('PASS ' + prefix + ' mutations ' + labels.length + '/' + labels.length)
}
