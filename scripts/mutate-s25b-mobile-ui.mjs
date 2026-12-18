import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * S25B 手机只读界面（真实 Electron 390×844）的变异证明：
 * 把「密级提示不画」「条目排序反了」「字段命中不写『字段』」「无结果文案变了」
 * 「暗色底色不对」这些旧 bug 分别放回去，verify-s25b-mobile-ui 必须都变红；
 * 恢复后必须绿（并重新生成正确的证据图）。
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = (command, args, timeout) =>
  spawnSync(command, args, { cwd: root, env, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true })
const tail = (text, n = 1600) => text.trim().slice(-n)

function compile(label) {
  const tsc = run(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], 240000)
  if (tsc.error || tsc.status !== 0) {
    throw new Error(`${label}: tsc failed:\n${tail(`${tsc.stdout ?? ''}\n${tsc.stderr ?? ''}`)}`)
  }
}

const verifyUi = () => run(process.execPath, ['scripts/verify-s25b-mobile-ui.mjs'], 420000)

const SCRIPT = 'main/mobile/phone-page-script.ts'
const STYLE = 'main/mobile/phone-page-style.ts'

const PANEL = 'renderer/src/components/ExportPanel.vue'
function buildApp() {
  const result = run(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build'], 120000)
  assert.equal(result.status, 0, tail(result.stderr))
}

const mutations = [
  { name: '角色名与对象属性重名', file: SCRIPT, before: 'var groups = Object.create(null)', after: 'var groups = {}', expected: /NOHIDDEN_RENDERED/ },
  { name: '搜索详情返回分支', file: SCRIPT, before: 'query ? back(', after: 'false ? back(', expected: /SEARCH_RETURN_LINK/ },
  { name: '窄屏路径禁止换行', file: STYLE, before: '.row-title { flex:', after: '.row-title { white-space: nowrap; flex:', expected: /NARROW_LONG_PATH/ },
  { name: '手机只读仍显示解锁提示', file: PANEL, before: `<template v-if="format !== 'phone'">`, after: '<template v-if="true">', expected: /PHONE_FIXED_SCOPE/ },
  {
    name: '密级提示不画（hasHidden 不再决定提示）',
    file: SCRIPT,
    before: '    if (data.hasHidden) {',
    after: '    if (false) {'
  },
  {
    name: '条目列表排序反了（最旧的在前）',
    file: SCRIPT,
    before: '      .sort(function (a, b) { return b.createdAt - a.createdAt })',
    after: '      .sort(function (a, b) { return a.createdAt - b.createdAt })'
  },
  {
    name: '字段命中不再标「字段」',
    file: SCRIPT,
    before: "      if (item.hit.inFields) parts.push('字段')",
    after: "      if (false) parts.push('字段')"
  },
  {
    name: '无结果文案变了',
    file: SCRIPT,
    before: "      app.appendChild(h('p', { class: 'empty', test: 'phone-empty', text: '没有找到相关条目。' }))",
    after: "      app.appendChild(h('p', { class: 'empty', test: 'phone-empty', text: '没有找到。' }))"
  },
  {
    name: '暗色底色错了（prefers-color-scheme: dark 不生效）',
    file: STYLE,
    before: '    --bg: #17181b;',
    after: '    --bg: #101010;'
  }
]

const files = [...new Set(mutations.map((mutation) => mutation.file))]
const originals = new Map(files.map((file) => [file, readFileSync(join(root, file), 'utf8')]))
const restore = () => {
  for (const [file, content] of originals) writeFileSync(join(root, file), content, 'utf8')
}

const started = Date.now()
let caught = 0
try {
  for (const [index, mutation] of mutations.entries()) {
    const label = `mutation ${index + 1}/${mutations.length}`
    const at = Date.now()
    const original = originals.get(mutation.file)
    assert.ok(original, `${mutation.file}: missing original`)
    assert.equal(
      original.split(mutation.before).length - 1,
      1,
      `${mutation.name}: target must occur exactly once in ${mutation.file}`
    )
    writeFileSync(join(root, mutation.file), original.replace(mutation.before, mutation.after), 'utf8')
    try {
      compile(label)
      if (mutation.file === PANEL) buildApp()
      const result = verifyUi()
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.notEqual(result.status, 0, `${mutation.name}: old behavior unexpectedly passed`)
      assert.match(output, mutation.expected ?? /AssertionError|ERR_ASSERTION|断言/, `${mutation.name}: failed at the wrong assertion:\n${tail(output)}`)
      caught += 1
      const line =
        output
          .split(/\r?\n/)
          .map((text) => text.trim())
          .find((text) => text.includes('ERR_ASSERTION') || text.includes('AssertionError')) ?? ''
      console.log(`PASS ${label} [${mutation.name}] (${((Date.now() - at) / 1000).toFixed(1)}s) -> ${line.slice(0, 160)}`)
    } finally {
      restore()
      if (mutation.file === PANEL) buildApp()
    }
  }
  for (const [file, content] of originals) {
    assert.equal(readFileSync(join(root, file), 'utf8'), content, `${file}: source was not restored`)
  }
  compile('restored green')
  const green = verifyUi()
  const greenOutput = `${green.stdout ?? ''}\n${green.stderr ?? ''}`
  assert.equal(green.status, 0, `restored code failed:\n${tail(greenOutput, 3000)}`)
  console.log(
    `PASS restored code: S25B mobile UI green (${caught}/${mutations.length} mutations caught) in ${(
      (Date.now() - started) /
      1000
    ).toFixed(1)}s`
  )
} finally {
  restore()
}
