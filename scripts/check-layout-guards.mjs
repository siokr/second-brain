/**
 * 静态守卫：把「布局骨架」的几条硬约束变成会报错的检查。
 *
 * 为什么需要它：
 * S4.6 的两个真实现场都是「改一处、另一处静默不对」——
 *   1. inspector 宽度写在 DetailPane 的 width 与 App.vue 的 padding-right 两处，
 *      改一个就出现「正文被盖住 300px」，而 DOM 几何断言只在跑 UI 验收时才发现。
 *   2. 按钮曾是 5 种各自为政的 .btn 类，新加按钮的人只会照抄最近的那个文件。
 * 这类错没有类型错误、没有 lint 报错，只能靠读代码发现。那就让脚本读。
 *
 * 用法：node scripts/check-layout-guards.mjs
 * 退出码 0 = 全部通过；1 = 有违规（输出会写明该改用什么）。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeTypes } from '@vue/compiler-dom'
import { parse } from 'vue/compiler-sfc'
import ts from 'typescript'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(ROOT, 'renderer/src')

const failures = []
const checks = []
const fail = (rule, file, detail) => failures.push({ rule, file, detail })
const pass = (rule, detail) => checks.push({ rule, detail })

/** 递归收集检查范围内的文件。 */
function walk(dir, pattern = /\.(vue|css)$/) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full, pattern))
    else if (pattern.test(entry)) out.push(full)
  }
  return out
}

const files = walk(SRC)
const rel = (f) => relative(ROOT, f).replace(/\\/g, '/')

/** 去掉注释，避免把注释里的 `width: 300px` 当成违规 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\/[^\n]*/g, '')
}

/* ── 规则 1：inspector 宽度只能有一个来源 ───────────────────
 * 允许：base.css 里的 --inspector-w: NNpx
 * 禁止：其它地方出现 width: NNpx 给 .detail / .inspector，
 *       或 padding-right: NNpx 与 inspector 相关
 * 理由：两处不同步就会「正文被盖住」或「留白」，DOM 断言要跑整套 UI 才发现。
 */
const inspectorMagic = []
for (const file of files) {
  const raw = readFileSync(file, 'utf8')
  const text = stripComments(raw)

  // .detail / .inspector 规则块里的 width: <数字>px（不是 var(...)）
  const blockRe = /\.(detail|inspector)\b[^{]*\{([^}]*)\}/g
  let m
  while ((m = blockRe.exec(text)) !== null) {
    const body = m[2]
    const widthDecl = /width:\s*(\d+)px/g
    let w
    while ((w = widthDecl.exec(body)) !== null) {
      inspectorMagic.push(`${rel(file)}: .${m[1]} { width: ${w[1]}px }`)
    }
  }

  // 只有「让出 inspector 的那条规则」必须走变量：
  // 命中 .center.insp-* / .insp-open / .editor 里带 padding-right 的块。
  // 其它元素（比如树行的 padding-right: 10px）与 inspector 无关，不该报。
  const padBlockRe = /\.(center|editor)[^{]*\{([^}]*)\}/g
  let pb
  while ((pb = padBlockRe.exec(text)) !== null) {
    const body = pb[2]
    if (!/padding-right/.test(body)) continue
    const padDecl = /padding-right:\s*(\d+)px/g
    let p
    while ((p = padDecl.exec(body)) !== null) {
      inspectorMagic.push(`${rel(file)}: .${pb[1]} { padding-right: ${p[1]}px }`)
    }
  }
}
if (inspectorMagic.length === 0) {
  pass('inspector 宽度单一来源', '未发现写死的 width / padding-right')
} else {
  for (const hit of inspectorMagic) {
    fail(
      'inspector 宽度单一来源',
      hit,
      '改用 var(--inspector-w)（在 renderer/src/styles/base.css 定义，改一处即可）'
    )
  }
}

/* ── 规则 2：按钮只允许四层分级 + 旧 .btn 类不许复活 ───────
 * 允许：.btn-primary / .btn-secondary / .btn-ghost / .btn-danger
 * 禁止：class="btn"、class="btn primary"、.btn {} 等旧写法
 * 理由：S4.5 时有 5 种各自为政的 .btn 样式，新按钮会照抄最近的那个文件。
 */
const ALLOWED_BTN = ['btn-primary', 'btn-secondary', 'btn-ghost', 'btn-danger']
const btnViolations = []
for (const file of files) {
  const raw = readFileSync(file, 'utf8')
  const text = stripComments(raw)

  // 模板里 class="btn" / class="btn primary" / class="btn danger"
  const classRe = /class="([^"]*\bbtn\b[^"]*)"/g
  let c
  while ((c = classRe.exec(text)) !== null) {
    const value = c[1].trim()
    const tokens = value.split(/\s+/)
    // 只拦「裸 btn」或「btn + 旧修饰」；btn-primary 之类是合法 token
    const isLegacy = tokens.includes('btn')
    if (isLegacy) {
      btnViolations.push({ file: rel(file), snippet: `class="${value}"` })
    }
  }

  // 样式里 .btn {  /  .btn.primary {
  const styleRe = /^\s*\.btn(\s*\.|\s*\{|\s*:)/gm
  let s
  while ((s = styleRe.exec(text)) !== null) {
    btnViolations.push({ file: rel(file), snippet: s[0].trim() })
  }
}
if (btnViolations.length === 0) {
  pass('按钮四层分级', `只使用 ${ALLOWED_BTN.join(' / ')}`)
} else {
  for (const v of btnViolations) {
    fail(
      '按钮四层分级',
      `${v.file}: ${v.snippet}`,
      `改用 ${ALLOWED_BTN.join(' / ')}（base.css 已定义，不要再写局部 .btn）`
    )
  }
}

/* ── 规则 3：字符图标不许出现在界面代码里 ─────────────────
 * 禁止：⚙ ⋯ ▣ ▶ ✕ ✎ ⋮ 作为纯图标节点（注释与句子里的同名文字不算）
 * 例外：↳ 是旁支引用的行首装饰箭头，属排版符号而非控件图标，不在此列。
 * 理由：不同字体下宽高基线不同，DPI 变化会糊；统一走 NavIcon。
 */
const BANNED_GLYPHS = ['⚙', '⋯', '▣', '▶', '✕', '✎', '⋮']
const glyphViolations = []
for (const file of files) {
  if (!file.endsWith('.vue')) continue
  const raw = readFileSync(file, 'utf8')
  // 只检查 <template> 段，样式与脚本里出现这些字符无妨
  const tplMatch = raw.match(/<template>([\s\S]*?)<\/template>/)
  if (!tplMatch) continue
  const tpl = tplMatch[1].replace(/<!--[\s\S]*?-->/g, '')
  for (const glyph of BANNED_GLYPHS) {
    if (!tpl.includes(glyph)) continue
    /*
     * 只拦「纯图标节点」：字符是某个标签的完整文本内容，例如
     *   <button ...>✕</button>        ← 违规
     *   <span class="glyph">▣</span>  ← 违规
     *   <span>删除在右上角 ⋯ 里</span> ← 合法（是句子里的字，不是图标）
     * 判据：`>字<` 形式（前后都是标签边界）。
     */
    const asIcon = new RegExp('>\s*' + glyph + '\s*<')
    if (asIcon.test(tpl)) {
      glyphViolations.push({ file: rel(file), glyph })
    }
  }
}
if (glyphViolations.length === 0) {
  pass('字符图标', '模板里没有 ⚙ ⋯ ▣ ▶ ✕ ✎ ⋮ 纯图标节点')
} else {
  for (const v of glyphViolations) {
    fail('字符图标', `${v.file}: ${v.glyph}`, '改用 <NavIcon name="..." />（renderer/src/components/NavIcon.vue）')
  }
}

/* ── 规则 4：命令面板的统计必须走 roles:stats ─────────────
 * 禁止：在 RolePalette 或 App.vue 里对每个角色循环 listBranches + listEntries 数数
 * 理由：那是 1+Σ(1+Bi) 次往返；U20 已定用 roles:stats 一次拿全。
 */
const statsOffenders = []
for (const file of files) {
  const text = stripComments(readFileSync(file, 'utf8'))
  // 同时出现 listBranches 与 listEntries 的循环计数，视为绕过 roles:stats
  const hasLoopCount =
    /for\s*\([^)]*\)\s*\{[\s\S]{0,400}?listEntries/.test(text) ||
    /\.map\([^)]*\)[\s\S]{0,300}?listEntries\([^)]*\)\.length/.test(text)
  if (hasLoopCount && /listBranches/.test(text)) {
    statsOffenders.push(rel(file))
  }
}
if (statsOffenders.length === 0) {
  pass('角色统计走单次接口', '未发现逐角色循环计数')
} else {
  for (const f of statsOffenders) {
    fail('角色统计走单次接口', f, '改用 window.bridge.roleStats()（U20，一次往返拿全）')
  }
}

/* ── 规则 5：不许再用原生 <select> ──────────────────────────
 * 禁止：任何组件里出现 `<select`（SelectField.vue 自己的文档注释除外）
 * 理由：用户吐槽「按钮和下拉框还是初始样式，还是这么土」（两次，都是三星）。
 * 原生 select 的**弹层由系统绘制，CSS 改不动** —— 只要有人图省事再写一个，
 * 界面上就会重新出现一块"系统默认长相"。这条规则就是拦住它。
 */
const nativeSelects = []
for (const file of files) {
  if (rel(file).endsWith('SelectField.vue')) continue
  const text = stripComments(readFileSync(file, 'utf8'))
  if (/<select[\s>]/.test(text)) nativeSelects.push(rel(file))
}
if (nativeSelects.length === 0) {
  pass('下拉一律用 SelectField', '未发现原生 <select>')
} else {
  for (const f of nativeSelects) {
    fail('下拉一律用 SelectField', f, '换成 <SelectField :options="…" />（原生弹层 CSS 改不动，一定显土）')
  }
}

/* ── 规则 6：字号不许写死 px ────────────────────────────────
 * 禁止：样式里出现 `font-size: NNpx`
 * 理由：设置里的「字号」是写 `html { font-size }`、靠 rem 等比缩放的。
 * 只要有一处写死 px，那一处就不会跟着用户的选择变 ——
 * 上一版「字号三档」失效正是因为只有少数几处跟着变。
 * 允许：base.css 里的令牌定义（--fs-*: Nrem）与注释。
 */
const hardFontSizes = []
for (const file of files) {
  const text = stripComments(readFileSync(file, 'utf8'))
  const hit = text.match(/font-size:\s*[\d.]+px/)
  if (hit) hardFontSizes.push(`${rel(file)} → ${hit[0]}`)
}
if (hardFontSizes.length === 0) {
  pass('字号一律走 --fs-* 令牌', '未发现写死的 px 字号')
} else {
  for (const f of hardFontSizes) {
    fail('字号一律走 --fs-* 令牌', f, '改成 var(--fs-xs|sm|md|lg|xl)，否则调字号时这一处不会变')
  }
}

/* ── 工作台控件语义 ───────────────────────────────────────── */
function staticClasses(node) {
  return node.props.find(prop => prop.type === NodeTypes.ATTRIBUTE && prop.name === 'class')
    ?.value?.content.split(/\s+/) ?? []
}

const legacyClasses = ['ctl-btn', 'mini', 'primary']
const guardedClasses = new Set([...legacyClasses, 'status-text'])
const noClasses = { tokens: [], conditions: new Map() }

function parseExpression(text) {
  if (!text) return
  const source = ts.createSourceFile('template-binding.ts', `(${text})`, ts.ScriptTarget.Latest, true)
  const statement = source.statements[0]
  if (statement && ts.isExpressionStatement(statement)) return unwrap(statement.expression)
}

function unwrap(expression) {
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression
  return expression
}

function tokensVariant(text) {
  return { ...noClasses, tokens: text.split(/\s+/).filter(token => guardedClasses.has(token)) }
}

function combineClasses(groups, next) {
  return groups.flatMap(group => next.flatMap(extra => {
    for (const [name, value] of extra.conditions) {
      if (group.conditions.has(name) && group.conditions.get(name) !== value) return []
    }
    return [{ tokens: [...group.tokens, ...extra.tokens], conditions: new Map([...group.conditions, ...extra.conditions]) }]
  }))
}

function identifierCondition(expression, expected = true) {
  expression = unwrap(expression)
  if (ts.isIdentifier(expression)) return [expression.text, expected]
  if (ts.isPrefixUnaryExpression(expression) && expression.operator === ts.SyntaxKind.ExclamationToken) {
    return identifierCondition(expression.operand, !expected)
  }
}

function conditionalClasses(condition, yes, no = [noClasses]) {
  const predicate = unwrap(condition)
  if (predicate.kind === ts.SyntaxKind.TrueKeyword) return yes
  if (predicate.kind === ts.SyntaxKind.FalseKeyword) return no
  const symbol = identifierCondition(predicate)
  if (!symbol) return [...yes, ...no]
  const [name, value] = symbol
  const when = matches => [{ ...noClasses, conditions: new Map([[name, matches]]) }]
  return [...combineClasses(yes, when(value)), ...combineClasses(no, when(!value))]
}

function classVariants(expression) {
  expression = unwrap(expression)
  if (ts.isStringLiteralLike(expression)) return [tokensVariant(expression.text)]
  if (ts.isSpreadElement(expression)) return classVariants(expression.expression)
  if (ts.isArrayLiteralExpression(expression)) {
    return expression.elements.reduce((groups, item) => combineClasses(groups, classVariants(item)), [noClasses])
  }
  if (ts.isObjectLiteralExpression(expression)) {
    return expression.properties.reduce((groups, property) => {
      if (ts.isSpreadAssignment(property)) return combineClasses(groups, classVariants(property.expression))
      if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) return groups
      const name = ts.isComputedPropertyName(property.name) ? property.name.expression : property.name
      if (!ts.isIdentifier(name) && !ts.isStringLiteralLike(name)) return groups
      const variant = tokensVariant(name.text)
      if (!variant.tokens.length) return groups
      const enabled = ts.isShorthandPropertyAssignment(property) ? property.name : unwrap(property.initializer)
      if (enabled.kind === ts.SyntaxKind.FalseKeyword) return groups
      return combineClasses(groups, conditionalClasses(enabled, [variant]))
    }, [noClasses])
  }
  if (ts.isConditionalExpression(expression)) {
    return conditionalClasses(expression.condition, classVariants(expression.whenTrue), classVariants(expression.whenFalse))
  }
  if (ts.isBinaryExpression(expression)) {
    if (expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return conditionalClasses(expression.left, classVariants(expression.right))
    }
    if ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(expression.operatorToken.kind)) {
      return [...classVariants(expression.left), ...classVariants(expression.right)]
    }
  }
  return [noClasses]
}

function possibleClasses(node, tokens) {
  const binding = node.props.find(prop => prop.name === 'bind' && prop.arg?.content === 'class')?.exp?.content
  const expression = parseExpression(binding)
  if (!expression) return [tokens]
  return classVariants(expression).map(variant => [...tokens, ...variant.tokens])
}

function isUnexpectedBranchRowControl(node, tokens) {
  const click = node.props.find(prop => prop.name === 'on' && prop.arg?.content === 'click' && prop.exp)
  if (node.tag === 'input' && tokens.includes('rename')) return false
  if (node.tag === 'button' && tokens.includes('name') && !click) return false
  if (node.tag === 'button' && tokens.includes('chev') &&
    /^emit\(\s*['"]toggle['"]\s*,/.test(click?.exp.content ?? '')) return false
  const controlRole = node.props.some(prop => prop.name === 'role' && ['button', 'menuitem'].includes(prop.value?.content))
  return Boolean(click || controlRole || ['button', 'a', 'input'].includes(node.tag))
}

function hasLabelValue(expression) {
  if (!expression) return false
  expression = unwrap(expression)
  if (ts.isStringLiteralLike(expression)) return Boolean(expression.text.trim())
  if (ts.isConditionalExpression(expression)) {
    return hasLabelValue(expression.whenTrue) || hasLabelValue(expression.whenFalse)
  }
  return expression.kind !== ts.SyntaxKind.NullKeyword && expression.kind !== ts.SyntaxKind.FalseKeyword &&
    !(ts.isIdentifier(expression) && expression.text === 'undefined')
}

function hasLabel(node) {
  const attr = ['aria-label', 'aria-labelledby', 'title']
  return node.props.some(prop => {
    if (prop.type === NodeTypes.ATTRIBUTE) return attr.includes(prop.name) && Boolean(prop.value?.content.trim())
    if (prop.name !== 'bind' || !attr.includes(prop.arg?.content)) return false
    return hasLabelValue(parseExpression(prop.exp?.content))
  })
}

function hasText(node) {
  if (node.type === NodeTypes.TEXT) return Boolean(node.content.trim())
  if (node.type === NodeTypes.INTERPOLATION) return true
  if (node.type !== NodeTypes.ELEMENT || ['NavIcon', 'svg'].includes(node.tag)) return false
  if (node.props.some(prop => prop.name === 'aria-hidden' && prop.value?.content === 'true')) return false
  return node.children.some(hasText)
}

function hasIcon(node) {
  return node.type === NodeTypes.ELEMENT &&
    (['NavIcon', 'svg', 'img'].includes(node.tag) || node.children.some(hasIcon))
}

const controlRules = [
  ['控件不使用旧实心样式', '主操作使用 .btn-primary'],
  ['图标按钮有名称', '提供 aria-label、aria-labelledby 或 title'],
  ['分支行操作集中到菜单', '将改名和删除交给 BranchMenu'],
  ['只读状态使用文字', '将 .status-text 放在非按钮元素上']
]

for (const file of files.filter(file => file.endsWith('.vue'))) {
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const template = descriptor.template?.ast
  if (!template) continue
  for (const child of template.children) inspectControl(child, file)
}

function inspectControl(node, file, inBranchRow = false) {
  if (node.type !== NodeTypes.ELEMENT) return
  const tokens = staticClasses(node)
  const isBranchRow = inBranchRow || (file.endsWith('BranchTree.vue') && tokens.includes('row'))
  const location = `${rel(file)}:${node.loc.start.line}`
  function report(index) {
    const [rule, detail] = controlRules[index]
    fail(rule, location, detail)
  }
  if (inBranchRow && isUnexpectedBranchRowControl(node, tokens)) report(2)
  if (node.tag === 'button') {
    const variants = possibleClasses(node, tokens)
    if (variants.some(group => legacyClasses.every(token => group.includes(token)))) report(0)
    if (hasIcon(node) && !hasText(node) && !hasLabel(node)) report(1)
    if (variants.some(group => group.includes('status-text'))) report(3)
  }
  for (const child of node.children) inspectControl(child, file, isBranchRow)
}

for (const [rule, detail] of controlRules) {
  if (!failures.some(failure => failure.rule === rule)) pass(rule, detail)
}

const warmAccentRule = '渲染不使用旧暖金强调色'
const warmAccent = /#(?:d8a657|e3b768)(?:[\da-f]{2})?\b|rgba?\(\s*216(?:\s*,\s*|\s+)166(?:\s*,\s*|\s+)87\b/gi
// 只扫应用的渲染源码、入口模板和窗口配置。测试夹具与迁移注释可以引用旧颜色。
const themeSources = [...walk(SRC, /\.(vue|css|ts)$/), join(ROOT, 'renderer/index.html'), join(ROOT, 'main/index.ts')]
for (const file of themeSources) {
  const raw = readFileSync(file, 'utf8')
  let source = file.endsWith('.html')
    ? raw.replace(/<!--[^]*?-->/g, '').replace(/\/\*[^]*?\*\//g, '')
    : stripComments(raw)
  if (rel(file) === 'renderer/src/lib/themes.ts') {
    source = source.replace(/^\s*defineTheme\('warm', [^\n]*, '#d8a657', 'dark'\),$/m, '')
  }
  const matches = source.match(warmAccent)
  if (matches) fail(warmAccentRule, rel(file), `改用主题令牌（发现 ${[...new Set(matches)].join(' / ')}）`)
}
if (!failures.some(failure => failure.rule === warmAccentRule)) pass(warmAccentRule, '强调色跟随当前主题')

/* ── 输出 ──────────────────────────────────────────────── */
console.log(`检查文件：${files.length} 个\n`)
for (const c of checks) console.log(`✓ ${c.rule} — ${c.detail}`)
if (failures.length) {
  console.log('')
  for (const f of failures) {
    console.log(`✗ ${f.rule}`)
    console.log(`    ${f.file}`)
    console.log(`    → ${f.detail}`)
  }
  console.log(`\n❌ 布局守卫：${failures.length} 处违规`)
  process.exitCode = 1
} else {
  console.log(`\n✅ 布局守卫：${checks.length} 条规则全部通过`)
}
