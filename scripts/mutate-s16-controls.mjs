import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const components = 'renderer/src/components/'
const menu = components + 'BranchMenu.vue'
const editor = components + 'EntryEditor.vue'
const app = 'renderer/src/App.vue'
const branches = 'main/repos/branches.ts'
const branchLabel = '    :aria-label="`分支操作：${branch.name}`"\n    title="分支操作"'
const saveStatus = '<span v-if="saveStatus" class="save-status status-text" role="status">{{ saveStatus }}</span>'
const occupied = 'if (!childBranches && !entries && !sideRefs) return false'
const removalCheck = 'if (await blocked() || !window.confirm(`“${branch.name}”是空分支。确定删除？`) || await blocked()) return'
const mutations = [
  {
    file: menu,
    from: '@click.stop="emit(\'update:active\', !open)"',
    to: '@click="emit(\'update:active\', !open)"',
    ui: '点击其他分支的菜单不会切换浏览分支'
  },
  {
    file: editor,
    from: saveStatus,
    to: '<button v-if="saveStatus" class="save-status status-text" role="status">{{ saveStatus }}</button>',
    guard: '只读状态使用文字',
    ui: '未保存状态使用文字或标记'
  },
  {
    file: editor,
    from: saveStatus,
    to: '<button v-if="saveStatus" :class="[\'status-text\']">{{ saveStatus }}</button>',
    guard: '只读状态使用文字'
  },
  {
    file: app,
    from: removalCheck,
    to: 'if (!window.confirm(`“${branch.name}”是空分支。确定删除？`)) return',
    ui: '非空分支提示影响且不调用删除 IPC'
  },
  {
    file: app,
    from: occupied,
    to: 'if (!childBranches && !entries) return false',
    ui: '仅有旁支引用也不能删除'
  },
  {
    file: app,
    from: removalCheck,
    to: removalCheck.replace(' || await blocked())', ')'),
    ui: '确认期间分支变成非空时重新查询且不调用删除 IPC'
  },
  {
    file: branches,
    from: 'SELECT COUNT(*) AS c FROM branch WHERE parent_id = :id AND deleted_at IS NULL',
    to: 'SELECT COUNT(*) AS c FROM branch WHERE parent_id = :id',
    ui: '影响统计只读并忽略已软删除的数据'
  },
  {
    file: branches,
    edits: [
      { from: '  function remove(id: string, options?: { vaultLocked?: boolean }): void {\n    db.transaction(() => {', to: '  function remove(id: string, options?: { vaultLocked?: boolean }): void {\n    (() => {' },
      { from: '      markDeleted(id)\n    })', to: '      markDeleted(id)\n    })()' }
    ],
    data: '双连接删除不会留下活跃子分支'
  },
  {
    file: components + 'SettingsPanel.vue',
    from: 'class="btn-primary mini"',
    to: 'class="ctl-btn mini primary"',
    guard: '控件不使用旧实心样式'
  },
  {
    file: components + 'SettingsPanel.vue',
    from: 'class="btn-primary mini"',
    to: ':class="[\'ctl-btn\', \'mini\', { primary: !aiBusy }]"',
    guard: '控件不使用旧实心样式'
  },
  {
    file: components + 'SettingsPanel.vue',
    from: 'class="btn-primary mini"',
    to: ':class="{ \'ctl-btn\': true, mini: !aiBusy, primary: true }"',
    guard: '控件不使用旧实心样式'
  },
  {
    file: components + 'TemplateModal.vue',
    from: "import NavIcon from './NavIcon.vue'\n",
    to: '',
    guard: 'NavIcon 必须显式导入'
  },
  {
    file: components + 'SettingsPanel.vue',
    edits: [
      { from: '              <tbody>\n', to: '' },
      { from: '              </tbody>\n', to: '' }
    ],
    guard: '表格行必须放进分组'
  },
  {
    file: menu,
    from: branchLabel,
    to: '    data-mutation="unlabelled"',
    guard: '图标按钮有名称'
  },
  {
    file: menu,
    from: branchLabel,
    to: '    :aria-label="\'\'"',
    guard: '图标按钮有名称'
  },
  {
    file: menu,
    from: branchLabel,
    to: '    :title="\'   \'"',
    guard: '图标按钮有名称'
  },
  {
    file: components + 'BranchTree.vue',
    from: '        <BranchMenu',
    to: '        <button type="button" @click.stop="commitRename">归档</button>\n        <BranchMenu',
    guard: '分支行操作集中到菜单',
    ui: '每行一个操作菜单且没有行内改名或删除'
  },
  {
    file: components + 'BranchTree.vue',
    from: '          @contextmenu.stop\n',
    to: '',
    ui: '在改名输入右键保持编辑、未提交且不打开分支菜单'
  },
  {
    file: menu,
    from: 'closeWhenHidden: true',
    to: 'closeWhenHidden: false',
    ui: '分支按钮滚出树视口后关闭菜单（850px）'
  },
  {
    file: 'renderer/src/styles/base.css',
    from: '.ctl-menu-item.btn-danger {',
    to: '.ctl-menu-item:hover:not(.btn-danger) { background: var(--opt-hover); color: var(--text); }\n.ctl-menu-item.btn-danger {',
    ui: '已选排序项悬停仍保留选中色'
  },
  {
    file: editor,
    from: '  background: var(--ctl-bg);\n',
    to: '',
    ui: '缩放复位按钮使用控件底色'
  },
  {
    file: 'scripts/s16-controls-cleanup.mjs',
    from: '    for (const action of cleanup) await attempt(action)',
    to: '    for (const action of cleanup) await action()',
    ui: '验收和停止均失败仍清理目录并保留两个原始错误'
  }
]

const allowedClassFixture = {
  file: components + 'SettingsPanel.vue',
  from: 'class="btn-primary mini"',
  to: ':class="{ \'ctl-btn\': true, mini: aiBusy, primary: !aiBusy }"'
}

const guardScript = ['scripts/check-layout-guards.mjs']
const uiScript = ['--disable-warning=ExperimentalWarning', 'scripts/verify-s16-controls.mjs']
const dataScript = ['--disable-warning=ExperimentalWarning', 'out/verify/scripts/verify-s2.js']

function build() {
  execFileSync(process.execPath, ['node_modules/electron-vite/bin/electron-vite.js', 'build'], { cwd: root, stdio: 'pipe' })
}

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 60000 })
  if (result.error) throw result.error
  return { status: result.status, output: result.stdout + result.stderr }
}

function failsOnAssertion(args, expected, prefix = '✗ ') {
  const result = run(args)
  const assertion = result.output.split(/\r?\n/).find(line => line.startsWith(prefix + expected))
  if (result.status === 1 && assertion) {
    console.log(`✓ 如期变红\n${assertion}`)
    return true
  }
  console.log(`✗ 未捕获变异 ${expected}\n${result.output}`)
  return false
}

function compileVerifier() {
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.verify.json'], { cwd: root, stdio: 'inherit' })
}

function changeFile(mutation, verify) {
  const file = new URL('../' + mutation.file, import.meta.url)
  const original = readFileSync(file, 'utf8')
  let changed = original
  for (const { from, to } of mutation.edits ?? [mutation]) {
    if (changed.split(from).length !== 2) throw new Error(`变异点必须唯一：${mutation.file}`)
    changed = changed.replace(from, to)
  }
  try {
    writeFileSync(file, changed)
    return verify()
  } finally {
    writeFileSync(file, original)
  }
}

compileVerifier()
const classCheck = changeFile(allowedClassFixture, () => run(guardScript))
console.log(classCheck.status === 0
  ? '✓ 动态对象的互斥类组合保持放行'
  : `✗ 动态对象的互斥类组合被误报\n${classCheck.output}`)

let caught = 0
try {
  for (const mutation of mutations) {
    changeFile(mutation, () => {
      const guardCaught = !mutation.guard || failsOnAssertion(guardScript, mutation.guard)
      if (mutation.ui) build()
      const uiCaught = !mutation.ui || failsOnAssertion(uiScript, mutation.ui)
      if (mutation.data) compileVerifier()
      const dataCaught = !mutation.data || failsOnAssertion(dataScript, mutation.data, 'Error: 断言失败：')
      if (guardCaught && uiCaught && dataCaught) caught += 1
    })
  }
} finally {
  build()
  compileVerifier()
}
const guard = run(guardScript)
const ui = run(uiScript)
const data = run(dataScript)
console.log(guard.output.trimEnd())
console.log(ui.output.trimEnd())
console.log(data.output.trimEnd())
console.log(`S16 控件变异：${caught}/${mutations.length} 条如期变红，恢复后退出码 ${guard.status}/${ui.status}/${data.status}`)
if (caught !== mutations.length || [classCheck, guard, ui, data].some(result => result.status !== 0)) process.exitCode = 1
