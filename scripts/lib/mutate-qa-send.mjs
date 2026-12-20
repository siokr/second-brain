/** 在隔离目录中只改编译副本。每次必须由目标断言失败，不能把运行时异常当作证明。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const tmp = join(root, 'tmp')
export function mutateQaSend(script, prefix, edits) {
  mkdirSync(tmp, { recursive: true })
  const copy = mkdtempSync(join(tmp, script + '-mutation-'))
  function run(expected) {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(copy, 'scripts/' + script + '.js')], {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15000
    })
    if (result.error) throw result.error
    if (!expected) {
      assert.equal(result.status, 0, result.stderr)
      assert.ok(result.stdout.includes('PASS ' + prefix))
      console.log(result.stdout.trim())
      return
    }
    const label = /AssertionError \[ERR_ASSERTION\]: CHECK_(\w+)/.exec(result.stderr)?.[1]
    assert.equal(result.status, 1, expected)
    assert.equal(label, prefix + '_' + expected, expected + ' 错误位置不符')
    console.log('RED', label)
  }
  try {
    cpSync(join(root, 'out', 'verify'), copy, { recursive: true })
    run()
    for (const [label, anchor, replacement, module = 'qa-send'] of edits) {
      const file = join(copy, 'main/search/' + module + '.js')
      const original = readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
      assert.equal(original.split(anchor).length, 2, label + ' 变异点不唯一')
      writeFileSync(file, original.replace(anchor, replacement))
      try {
        run(label)
      } finally {
        writeFileSync(file, original)
      }
    }
    run()
    console.log('PASS ' + prefix + ' mutations ' + edits.length + '/' + edits.length)
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}
