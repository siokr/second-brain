/**
 * S11 检索的变异测试。
 *
 * 检索的错法都很安静：结果看起来正常，但少了几条、或者多给了不该给的。
 *
 * 用法：node scripts/mutate-s11.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NL = String.fromCharCode(10)

const MUTATIONS = [
  {
    id: '① 锁定时仍搜加密分支',
    bug: '不检查 vaultLocked：锁定分支照样进扫描循环，条目数被算进「搜索了 N 条」（D51 明禁）',
    file: 'main/search/index.ts',
    old: '    if (sensitive && vaultLocked) {',
    new: '    if (sensitive && Boolean(vaultLocked) && false) {',
    expect: '④b 锁定分支的条目不许计入「搜索了 N 条」'
  },
  {
    id: '② 锁定时静默跳过不报告',
    bug: '锁定分支直接 continue 但不标记不完整：用户以为搜完了全库',
    file: 'main/search/index.ts',
    old: '      complete = false',
    new: '      void 0',
    expect: '③ 结果标记为不完整'
  },
  {
    id: '③ 大小写敏感',
    bug: '不做 toLowerCase：同样的词大写搜不到',
    file: 'main/search/index.ts',
    old: '  const q = query.trim().toLowerCase()',
    new: '  const q = query.trim()',
    expect: '⑥ 大写关键词能搜到'
  },
  {
    id: '④ 只搜标题不搜正文',
    bug: '漏掉 body：用户搜正文内容永远 0 命中',
    file: 'main/search/index.ts',
    old: "    if (entry.bodyMd.toLowerCase().includes(q)) matchedIn.push('body')",
    new: "    if (false) matchedIn.push('body')",
    expect: '① 按正文搜到 1 条'
  },
  {
    id: '⑤ 不搜字段值',
    bug: '漏掉 fields：搜字段内容永远 0 命中',
    file: 'main/search/index.ts',
    old: '      if (text && text.toLowerCase().includes(q)) matchedIn.push(`fields.${key}`)',
    new: '      if (text && false) matchedIn.push(`fields.${key}`)',
    expect: '① 按字段值搜到 1 条'
  },
  {
    id: '⑥ 字段筛选不生效',
    bug: '不检查 filter：用户设「抽数 > 50」却返回全部',
    file: 'main/search/index.ts',
    old: '    if (!satisfies(value, filter)) return []',
    new: '    void value; void filter',
    expect: '⑤ rating > 4 命中 1 条'
  },
  {
    id: '⑦ 空关键词 + 只有筛选 → 永远 0 命中',
    bug: '不加 filter 标记：只有筛选条件的搜索全空（真实修复的缺陷）',
    file: 'main/search/index.ts',
    old: "  if (matchedIn.length === 0 && fieldFilters.length > 0) {\n    matchedIn.push('filter')\n  }",
    new: '  void 0',
    expect: '⑤ rating > 4 命中 1 条'
  },
  {
    id: '⑧ 字符串当数字比大小',
    bug: '不检查 typeof number：文本 "50" 会被当成数字参与比较',
    file: 'main/search/index.ts',
    old: '    if (typeof value !== \'number\' || typeof filter.value !== \'number\') return false',
    new: '    if (false) return false',
    expect: '字符串 "50" 不做数值比较'
  },
  {
    id: '⑨ 结果不排序',
    bug: '不按时间倒序：用户找最近的东西要先翻到底',
    file: 'main/search/index.ts',
    old: '  hits.sort((a, b) => b.createdAt - a.createdAt)',
    new: '  void 0',
    expect: '⑦ 结果按创建时间倒序'
  },
  {
    id: '⑩ 0 命中不给"不完整"提示',
    bug: '有缺口但 complete 恒为 true：用户以为库里真没有',
    file: 'main/search/index.ts',
    old: '    complete,\n    message: buildMessage(hits.length, complete)',
    new: '    complete: true,\n    message: buildMessage(hits.length, complete)',
    expect: '③ 结果标记为不完整'
  },
  {
    id: '⑪ 提示里回显跳过的分支数',
    bug: '把「N 个分支未搜」写回提示：搜索框成了数加密分支规模的探针（D51 明确禁止）',
    file: 'main/search/index.ts',
    old: '  return `${base}，但有内容因保险库锁定或读不出来没有搜到，解锁后重试。`',
    new: '  return `${base}，但有内容因保险库锁定或读不出来没有搜到，解锁后重试（${hits + 1} 个分支）。`',
    expect: '③b 缺口提示里除命中数外不许出现数字'
  }
]

function run(cmd, args) {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }) }
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`找不到可执行文件 ${cmd}`)
    return { ok: false, out: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

function compile() {
  return run(process.execPath, [resolve(ROOT, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.verify.json'])
}

let allGood = true
const summary = []

for (const m of MUTATIONS) {
  const path = resolve(ROOT, m.file)
  const original = readFileSync(path, 'utf8')

  if (!original.includes(m.old)) {
    console.log(`✗ ${m.id}：变异点找不到（源码已变），跳过`)
    allGood = false
    summary.push({ id: m.id, verdict: '变异点失配' })
    continue
  }

  writeFileSync(path, original.replace(m.old, () => m.new), 'utf8')
  try {
    const build = compile()
    if (!build.ok) {
      console.log(`⚠ ${m.id}：变异后编译失败，这不是有效证据`)
      console.log(`   ${(build.out.split('\n').find((l) => l.includes('error')) ?? '').trim()}`)
      allGood = false
      summary.push({ id: m.id, verdict: '编译失败（无效变异）' })
      continue
    }

    const result = run(process.execPath, [
      '--disable-warning=ExperimentalWarning',
      'out/verify/scripts/verify-s11.js'
    ])
    if (result.ok) {
      console.log(`✗ ${m.id}：放回 bug 后仍然全绿 —— 这条断言是假的`)
      allGood = false
      summary.push({ id: m.id, verdict: '仍然全绿（假断言）' })
    } else if (!result.out.includes(m.expect)) {
      console.log(`? ${m.id}：变红了，但不是预期的那条断言`)
      console.log(`   实际红在：${(result.out.split('\n').find((l) => l.includes('断言失败')) ?? '').trim()}`)
      summary.push({ id: m.id, verdict: '红在别的断言上' })
      allGood = false
    } else {
      console.log(`✓ ${m.id}：如期变红 — ${m.bug}`)
      console.log(`   ${(result.out.split('\n').find((l) => l.includes('断言失败')) ?? '').trim()}`)
      summary.push({ id: m.id, verdict: '如期变红' })
    }
  } finally {
    writeFileSync(path, original, 'utf8')
  }
}

const build = compile()
const restored = build.ok
  ? run(process.execPath, ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s11.js'])
  : build

console.log('\n' + '─'.repeat(64))
for (const s of summary) console.log(`${s.verdict.padEnd(22)} ${s.id}`)
console.log('─'.repeat(64))

if (!restored.ok) {
  console.log('✗ 还原后仍未通过，源码可能没恢复干净')
  process.exitCode = 1
} else if (!allGood) {
  console.log('❌ 变异测试：有断言没被证明有效')
  process.exitCode = 1
} else {
  console.log(`✅ 变异测试：${MUTATIONS.length} 条变异全部如期变红，还原后全绿`)
  console.log(restored.out.trim().split('\n').pop())
}
