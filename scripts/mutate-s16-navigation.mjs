import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const rail = 'renderer/src/components/IconRail.vue'
const sidebar = 'renderer/src/components/MemorySidebar.vue'
const mutations = [
  {
    file: rail,
    edits: [
      ['  width: var(--nav-width);', '  width: 56px;'],
      ['  flex: 0 0 var(--nav-width);', '  flex: 0 0 56px;']
    ],
    expects: ['展开时放大图标同步增大栏宽、行高和行距', '收起时图标缩小同步缩小栏宽、行高和行距']
  },
  {
    file: rail,
    edits: [['  gap: calc(var(--icon-size) / 4);', '  gap: 4px;']],
    expects: ['展开时放大图标同步增大栏宽、行高和行距', '收起时图标缩小同步缩小栏宽、行高和行距']
  },
  {
    file: rail,
    edits: [['  writeBool(NAV_OPEN_KEY, expanded.value)', '  // mutation: forget the navigation preference']],
    expects: ['刷新后记住收起状态']
  },
  {
    file: sidebar,
    edits: [
      ["const HEIGHT_KEY = 'second-brain:mem-tree-height'", "const treeOpen = ref(true)\nconst HEIGHT_KEY = 'second-brain:mem-tree-height'"],
      ['<div ref="treePart" class="tree-part"', '<div v-if="treeOpen" ref="treePart" class="tree-part"'],
      ['      class="split"\n', '      v-if="treeOpen"\n      class="split"\n'],
      ['@select="selectTreeBranch"', '@select="selectTreeBranch($event); treeOpen = false"']
    ],
    expects: ['选择分支更新列表，同时分支树保持可见']
  },
  {
    file: sidebar,
    edits: [['  writeNumber(HEIGHT_KEY, treeHeight.value)', '  // mutation: forget the splitter height']],
    expects: ['刷新后恢复拖动后的分支区域高度']
  },
  {
    file: sidebar,
    edits: [['  min-height: 160px;', '  min-height: 0;']],
    expects: ['窄窗口保留足够空间显示条目列表']
  },
  {
    file: 'renderer/src/components/EntryList.vue',
    edits: [
      ['    <nav v-if="path.length > 1" class="branch-path" aria-label="上级分支">', '    <div class="crumbs" :style="{ \'--role-accent\': accent }">'],
      ['    </nav>\n    <div class="crumbs" :style="{ \'--role-accent\': accent }">\n', '']
    ],
    expects: ['20 层路径在侧栏 320px 可见分支名、条数和排序', '20 层路径在侧栏 240px 可见分支名、条数和排序']
  },
  {
    file: 'renderer/src/styles/base.css',
    edits: [['  --inspector-w: clamp(200px, calc(100vw - 760px), 300px);', '  --inspector-w: 300px;']],
    verifier: 'scripts/verify-s46-ui.mjs',
    expects: ['960 导航展开且检查器打开：编辑器 ≥280px']
  },
  {
    file: 'renderer/src/components/EntryEditor.vue',
    edits: [['.ed-actions {\n  display: flex;\n  flex-wrap: wrap;', '.ed-actions {\n  display: flex;']],
    verifier: 'scripts/verify-s46-ui.mjs',
    expects: ['960 导航展开且检查器打开：编辑器与检查器无局部横向溢出']
  },
  {
    file: sidebar,
    edits: [["  window.addEventListener('pointercancel', onSplitEnd)\n", '']],
    expects: ['分隔条 pointercancel 后无按键移动不会改高度']
  },
  {
    file: sidebar,
    edits: [["  target.addEventListener('lostpointercapture', onSplitEnd)\n", '']],
    expects: ['分隔条 lostpointercapture 后无按键移动不会改高度']
  },
  {
    file: sidebar,
    edits: [["  if (branchId !== props.activeBranchId) emit('select', branchId)", "  emit('select', branchId)"]],
    expects: ['重复点击已选分支不会重查列表或增加访问次数']
  },
  {
    file: 'renderer/src/components/EntryEditor.vue',
    edits: [['  justify-content: flex-end;\n', '']],
    verifier: 'scripts/verify-s46-ui.mjs',
    expects: ['960×640 检查器打开时更多菜单位于编辑器和视口内']
  }
]

function build() {
  execFileSync(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build'], { cwd: root, stdio: 'pipe' })
}

function verify(script = 'scripts/verify-s16-navigation.mjs') {
  const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', script], {
    cwd: root, encoding: 'utf8', timeout: 60000
  })
  if (result.error) throw result.error
  return { status: result.status, output: result.stdout + result.stderr }
}

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd: root, stdio: 'inherit' })
let caught = 0
try {
  for (const mutation of mutations) {
    const file = new URL('../' + mutation.file, import.meta.url)
    const original = readFileSync(file, 'utf8')
    const eol = original.includes('\r\n') ? '\r\n' : '\n'
    let replaced = original
    for (const [from, to] of mutation.edits) {
      const anchor = from.replaceAll('\n', eol)
      if (replaced.split(anchor).length !== 2) throw new Error(`变异点不唯一：${mutation.file} / ${from}`)
      replaced = replaced.replace(anchor, to.replaceAll('\n', eol))
    }
    try {
      writeFileSync(file, replaced)
      build()
      const { status, output } = verify(mutation.verifier)
      const lines = mutation.expects.map(label => output.split(/\r?\n/).find(line => line.startsWith(`✗ ${label}`)))
      if (status === 1 && lines.every(Boolean)) {
        caught += 1
        console.log(`✓ 如期变红\n${lines.join('\n')}`)
      } else {
        console.log(`✗ 未捕获预期变异\n${output}`)
      }
    } finally {
      writeFileSync(file, original)
    }
  }
} finally {
  build()
}

const final = verify()
console.log(final.output.trimEnd())
console.log(`S16 导航变异：${caught}/${mutations.length} 条如期变红，恢复后退出码 ${final.status}`)
if (caught !== mutations.length || final.status !== 0) process.exitCode = 1
