/** 在隔离的 Electron 构建副本中断开桥接，再恢复。只接受指定断言失败。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const tmp = resolve('tmp')
const app = mkdtempSync(join(tmp, 's26b-window-mutation-'))
const preload = join(app, 'preload/index.js')
function probe(label) {
  const result = spawnSync(process.execPath, ['scripts/verify-s26b-window.mjs', app], {
    encoding: 'utf8', timeout: 45000, windowsHide: true
  })
  if (result.error) throw result.error
  if (!label) {
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /PASS real Electron QA/)
    return
  }
  assert.equal(result.status, 1)
  assert.equal(/AssertionError \[ERR_ASSERTION\]: (\w+)/.exec(result.stderr)?.[1], label, result.stderr)
  console.log('RED', label)
}

try {
  for (const part of ['main', 'renderer', 'preload']) {
    cpSync(join('out', part), join(app, part), { recursive: true })
  }
  writeFileSync(join(app, 'package.json'), JSON.stringify({ main: 'main/index.js', name: 'second-brain', version: '0.1.0' }))
  const source = readFileSync(preload, 'utf8')
  probe()
  const role = 'electron.ipcRenderer.send(IPC.QA_ROLE, roleId)'
  for (const [label, anchor, replacement] of [
    ['CLEAR', 'electron.ipcRenderer.send(IPC.QA_CLEAR)', 'undefined'],
    ['ROLE', role, '(globalThis.qaFirst ??= roleId) === roleId && ' + role]
  ]) {
    assert.equal(source.split(anchor).length, 2)
    writeFileSync(preload, source.replace(anchor, replacement))
    probe(label)
  }
  writeFileSync(preload, source)
  probe()
  console.log('PASS S26B window mutations 2/2')
} finally {
  if (dirname(app) === tmp) rmSync(app, { recursive: true, force: true })
}
