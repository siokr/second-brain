import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))

function runNode(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 60000 })
  if (result.error) throw result.error
  return { status: result.status, output: result.stdout + result.stderr }
}

export function compileVerification() {
  const tsc = resolve(root, 'node_modules/typescript/bin/tsc')
  const result = runNode([tsc, '-p', 'tsconfig.verify.json'])
  if (result.status !== 0) throw new Error(`验收源码编译失败\n${result.output}`)
}

export function verifyCompiled(script, cases = []) {
  return runNode(['--disable-warning=ExperimentalWarning', `out/verify/scripts/${script}`, ...cases])
}

export function withRestoredVerification(run) {
  const originals = new Map()
  const failures = []
  try {
    run((file, change, verify) => {
      const target = resolve(root, file)
      if (!originals.has(target)) originals.set(target, readFileSync(target))
      const original = originals.get(target)
      writeFileSync(target, change(original.toString('utf8').replaceAll('\r\n', '\n')))
      verify()
      writeFileSync(target, original)
    })
  } catch (error) {
    failures.push(error)
  } finally {
    for (const [target, original] of originals) {
      try {
        writeFileSync(target, original)
      } catch (error) {
        failures.push(new Error(`恢复源码失败：${target}`, { cause: error }))
      }
    }
    try {
      compileVerification()
    } catch (error) {
      failures.push(new Error('恢复源码后的验收编译失败', { cause: error }))
    }
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, '变异测试或恢复验收产物失败')
}
