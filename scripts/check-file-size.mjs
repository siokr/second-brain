/**
 * 提交前拦「太大的文件」。
 *
 * ## 为什么要有这个
 *
 * agent 每次读文件都是把整个文件塞进上下文。一个 3000 行的 App.vue 会让后续每一次
 * 改动都很贵，而且它一旦长成这样，谁都不敢拆（改一行要读全篇）。
 * 所以把「文件多大算大」变成提交时的一道硬门槛，而不是靠自觉。
 *
 * 阈值 20KB（≈5000 token）：超过它的文件基本都值得按功能拆开。
 *
 * ## 基线（.file-size-baseline.json）
 *
 * 仓库里已经有 9 个文件超了标。**这一步不拆它们**（拆是另一件事，见 AGENTS §5），
 * 但也不允许它们继续变大：基线记下当前字节数，只要不比基线大就放行。
 * 新文件超标直接拒——这样仓库不会再多出第十个。
 *
 * ## 怎么跑
 *
 * 由 `.githooks/pre-commit` 自动调用（`npm run hooks:install` 装一次）。
 * 手动检查全部已暂存文件：`node scripts/check-file-size.mjs`
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LIMIT_BYTES = 20 * 1024
const BASELINE = resolve(ROOT, '.file-size-baseline.json')

/** 这些不是「agent 要读的源码」：锁文件、二进制、构建产物、文档配图 */
const SKIP_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg',
  '.pdf', '.zip', '.gz', '.mp4', '.mp3', '.woff', '.woff2', '.ttf'
])
const SKIP_NAMES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'])

function stagedFiles() {
  try {
    const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], {
      cwd: ROOT,
      encoding: 'utf8'
    })
    return out.split('\n').map((line) => line.trim()).filter(Boolean)
  } catch {
    /* 不在 git 仓库里（或没有暂存区）就当没有文件要查 */
    return []
  }
}

function loadBaseline() {
  try {
    return JSON.parse(readFileSync(BASELINE, 'utf8'))
  } catch {
    return {}
  }
}

const baseline = loadBaseline()
const violations = []
const grandfathered = []

for (const rel of stagedFiles()) {
  if (SKIP_NAMES.has(rel.split('/').pop() ?? '')) continue
  if (SKIP_EXT.has(extname(rel).toLowerCase())) continue

  let size = 0
  try {
    size = statSync(resolve(ROOT, rel)).size
  } catch {
    continue
  }
  if (size <= LIMIT_BYTES) continue

  const allowed = baseline[rel]
  if (typeof allowed === 'number' && size <= allowed) {
    grandfathered.push(`${rel}（${Math.round(size / 1024)}KB，基线内）`)
    continue
  }
  violations.push({ rel, size, baseline: allowed })
}

if (grandfathered.length) {
  console.log('ℹ 以下文件本来就超标（基线内放行，但别再变大）：')
  for (const line of grandfathered) console.log(`   ${line}`)
}

if (violations.length === 0) {
  console.log('✓ 文件大小检查通过（单文件上限 20KB ≈ 5000 token）')
  process.exit(0)
}

console.error('')
console.error('✗ 提交被拒绝：以下文件超过 20KB（≈5000 token）')
console.error('')
for (const v of violations) {
  const kb = Math.round(v.size / 1024)
  const hint =
    typeof v.baseline === 'number'
      ? `比基线（${Math.round(v.baseline / 1024)}KB）还大`
      : '新超标'
  console.error(`   ${v.rel}  ${kb}KB  ${hint}`)
}
console.error('')
console.error('怎么办：')
console.error('  1. 按功能把它拆成几个文件（推荐）——一次提交只拆一个，好回滚')
console.error('  2. 大段说明性内容挪进 docs/，源码里只留一行指过去')
console.error('  3. 确实拆不动（如一个完整测试脚本），把它的当前大小写进')
console.error('     .file-size-baseline.json —— 但这只是允许它停在现在这个尺寸，')
console.error('     不是允许它继续长')
console.error('')
process.exit(1)
