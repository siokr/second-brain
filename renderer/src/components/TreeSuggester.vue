<script setup lang="ts">
/**
 * 建议分支树面板（S13 / D23）。
 *
 * ## 这里的树是「草稿」，点确认才入库
 *
 * AI 给的东西一律先落到本地 draft 里：改名、删节点、加节点都在本地做，
 * 只有点「就用这棵树」才走 `applyTree`（AGENTS §6：AI 产出永不直接入库）。
 *
 * ## 为什么把树拍平成一列再渲染
 *
 * `<script setup>` 不支持组件自引用，而递归地画一棵树要么拆出子组件、
 * 要么拍平。拍平的好处是不用再传 props/emits 一层层往回冒事件，
 * 改名/删除直接操作 draft 对象即可——这个面板的编辑粒度就是「一行」。
 *
 * ## 上限在界面上也要挡
 *
 * 后端会截断，但用户不该在点确认之后才发现「我加的第 13 个节点没了」。
 * 所以到上限就把「加」按钮禁掉，并说明为什么。
 */
import { computed, ref, watch } from 'vue'
import type { ProposedBranchNode, TreeTemplateView } from '@shared/ai'
import type { Role } from '@shared/domain'
import NavIcon from './NavIcon.vue'

const props = defineProps<{
  open: boolean
  role: Role | null
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'applied', firstBranchId: string | null): void
}>()

/** 和后端 TREE_LIMITS 保持一致（后端仍会再校验一次） */
const MAX_DEPTH = 3
const MAX_NODES = 12

interface DraftNode {
  /** v-for 的稳定 key；名字会变，不能拿名字当 key */
  key: string
  name: string
  children: DraftNode[]
}

let keySeq = 0
const nextKey = (): string => `n${(keySeq += 1)}`

const hint = ref('')
const draft = ref<DraftNode[]>([])
const loading = ref(false)
const applying = ref(false)
const error = ref<string | null>(null)
const notes = ref<string[]>([])
/** null = 还没试过；'ai' = AI 给的；'template' = 起步模板 */
const source = ref<'ai' | 'template' | null>(null)
const templates = ref<TreeTemplateView[]>([])
/** AI 用不了时的说明（和 error 分开：这不是用户操作错了） */
const fallbackReason = ref<string | null>(null)
/* 编辑区是否已展开：点「让 AI 给建议」或「自己从头写」之后才显示，
 * 否则一进来就是一片空表格，比空白还吓人 */
const visible = ref(false)

const toDraft = (nodes: ProposedBranchNode[]): DraftNode[] =>
  nodes.map((node) => ({
    key: nextKey(),
    name: node.name,
    children: toDraft(node.children)
  }))

/** 拍平成一列：父节点在前，子节点跟在后面 */
const rows = computed(() => {
  const out: { node: DraftNode; depth: number }[] = []
  const walk = (nodes: DraftNode[], depth: number): void => {
    for (const node of nodes) {
      out.push({ node, depth })
      walk(node.children, depth + 1)
    }
  }
  walk(draft.value, 1)
  return out
})

const nodeCount = computed(() => rows.value.length)
const depth = computed(() => rows.value.reduce((max, row) => Math.max(max, row.depth), 0))
const canAddMore = computed(() => nodeCount.value < MAX_NODES)

function findParent(target: DraftNode): DraftNode | null {
  const walk = (nodes: DraftNode[]): DraftNode | null => {
    for (const node of nodes) {
      if (node.children.includes(target)) return node
      const hit = walk(node.children)
      if (hit) return hit
    }
    return null
  }
  return walk(draft.value)
}

function remove(node: DraftNode): void {
  const parent = findParent(node)
  if (parent) {
    parent.children = parent.children.filter((child) => child !== node)
    return
  }
  draft.value = draft.value.filter((item) => item !== node)
}

function addChild(node: DraftNode): void {
  if (!canAddMore.value) return
  node.children.push({ key: nextKey(), name: '', children: [] })
}

function addRoot(): void {
  if (!canAddMore.value) return
  draft.value.push({ key: nextKey(), name: '', children: [] })
}

/** 回车 = 加子分支（到顶了就不动） */
function onEnter(node: DraftNode, depthOfRow: number): void {
  if (depthOfRow >= MAX_DEPTH) return
  addChild(node)
}

/** 校验：至少一个节点、每个节点都有名字 */
function validate(): string | null {
  if (nodeCount.value === 0) return '至少留一个分支'
  const blank = rows.value.find((row) => !row.node.name.trim())
  if (blank) return '有一个分支还没起名字'
  if (nodeCount.value > MAX_NODES) return `分支太多了（上限 ${MAX_NODES} 个）`
  if (depth.value > MAX_DEPTH) return `层级太深了（上限 ${MAX_DEPTH} 层）`
  return null
}

/** 把 draft 还原成普通对象（去掉 key），桥上传给主进程 */
function toPlain(nodes: DraftNode[]): ProposedBranchNode[] {
  return nodes.map((node) => ({
    name: node.name.trim(),
    children: toPlain(node.children)
  }))
}

async function suggest(): Promise<void> {
  if (!props.role) return
  loading.value = true
  error.value = null
  fallbackReason.value = null
  try {
    const result = await window.bridge.aiSuggestTree({
      roleId: props.role.id,
      hint: hint.value.trim()
    })
    if (result.ok) {
      draft.value = toDraft(result.tree)
      notes.value = result.notes
      source.value = result.source
      templates.value = []
      visible.value = true
      return
    }
    /* AI 用不了不是错误页：把模板摆出来让用户继续 */
    fallbackReason.value = result.reason
    templates.value = result.templates
    source.value = 'template'
    visible.value = true
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

/** 用一个起步模板填进草案（仍然可改） */
function useTemplate(template: TreeTemplateView): void {
  draft.value = toDraft(template.tree)
  notes.value = []
  source.value = 'template'
}

async function apply(): Promise<void> {
  if (!props.role) return
  const problem = validate()
  if (problem) {
    error.value = problem
    return
  }
  applying.value = true
  error.value = null
  try {
    const result = await window.bridge.applyTree({
      roleId: props.role.id,
      tree: toPlain(draft.value)
    })
    emit('applied', result.firstBranchId)
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    applying.value = false
  }
}

/* 面板收进空状态（visible）：点「AI 起一棵树」之后才展开编辑区 */

function reset(): void {
  hint.value = ''
  draft.value = []
  notes.value = []
  templates.value = []
  error.value = null
  fallbackReason.value = null
  source.value = null
  visible.value = false
}

watch(
  () => props.open,
  (open) => {
    if (open) reset()
  }
)
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <section class="panel" role="dialog" aria-modal="true" aria-label="用 AI 起一棵分支树">
      <header class="head">
        <NavIcon name="tree" :size="16" />
        <h3>给「{{ role?.name ?? '这个角色' }}」起一棵树</h3>
        <div class="spacer" />
        <button type="button" class="btn-ghost" title="关闭" @click="emit('close')">
          <NavIcon name="close" :size="14" />
        </button>
      </header>

      <!-- 第一步：说一句话（可选），让 AI 给个初稿 -->
      <div v-if="!visible" class="intro">
        <p class="lede">
          描述一下这个角色是怎么过日子的，AI 会给一棵可以改的分支树。
          不给描述也行，它会只看角色名。
        </p>
        <input
          v-model="hint"
          class="hint"
          type="text"
          maxlength="300"
          placeholder="比如：上班族的日常，关心的有项目、会议、身体健康"
          @keyup.enter="suggest"
        />
        <p class="privacy">会把角色名和这句描述发给 DeepSeek，不涉及任何条目内容。</p>
        <div class="actions">
          <button type="button" class="btn-primary" :disabled="loading" @click="suggest">
            {{ loading ? '正在想…' : '让 AI 给建议' }}
          </button>
          <button type="button" class="btn-ghost" @click="visible = true">自己从头写</button>
        </div>
        <p v-if="error" class="banner danger">{{ error }}</p>
      </div>

      <!-- 第二步：可编辑的树 -->
      <template v-else>
        <div v-if="fallbackReason" class="banner warn">
          AI 这次没用上：{{ fallbackReason }}
        </div>
        <div v-if="notes.length" class="banner warn">
          模型给的东西超出了上限，已经替你收了一下：
          <ul>
            <li v-for="note in notes" :key="note">{{ note }}</li>
          </ul>
        </div>

        <div class="meta">
          <span>深度 {{ depth }}/{{ MAX_DEPTH }}</span>
          <span>节点 {{ nodeCount }}/{{ MAX_NODES }}</span>
          <span v-if="source === 'template'" class="tag">起步模板</span>
          <span v-else-if="source === 'ai'" class="tag">AI 建议</span>
          <div class="spacer" />
          <button type="button" class="btn-ghost" :disabled="!canAddMore" @click="addRoot">
            + 顶层分支
          </button>
        </div>

        <ul v-if="rows.length" class="tree">
          <li
            v-for="row in rows"
            :key="row.node.key"
            class="row"
            :style="{ paddingLeft: (row.depth - 1) * 18 + 'px' }"
          >
            <span class="branch-mark" aria-hidden="true" />
            <input
              v-model="row.node.name"
              class="name"
              type="text"
              maxlength="20"
              placeholder="分支名"
              @keyup.enter="onEnter(row.node, row.depth)"
            />
            <span class="row-actions">
              <button
                type="button"
                class="btn-ghost"
                :disabled="row.depth >= MAX_DEPTH || !canAddMore"
                :title="row.depth >= MAX_DEPTH ? `最多 ${MAX_DEPTH} 层` : '加一个子分支'"
                @click="addChild(row.node)"
              >
                + 子分支
              </button>
              <button type="button" class="btn-danger" title="删掉这个分支" @click="remove(row.node)">
                删
              </button>
            </span>
          </li>
        </ul>

        <!-- 空列表不能是一片空白：用户刚点完按钮，得知道下一步点哪 -->
        <p v-if="!rows.length" class="empty-tree">
          还没有分支。选一个起步模板，或者点上面的「+ 顶层分支」自己写。
        </p>

        <p v-if="templates.length" class="templates">
          或者从一个起步模板开始改：
          <button
            v-for="template in templates"
            :key="template.id"
            type="button"
            class="btn-secondary chip"
            @click="useTemplate(template)"
          >
            {{ template.label }}
          </button>
        </p>

        <p v-if="error" class="banner danger">{{ error }}</p>

        <footer class="foot">
          <span class="hint-text">改完点确认才会真的建分支，现在库里还是空的。</span>
          <div class="spacer" />
          <button type="button" class="btn-ghost" @click="emit('close')">取消</button>
          <button type="button" class="btn-primary" :disabled="applying" @click="apply">
            {{ applying ? '正在建…' : '就用这棵树' }}
          </button>
        </footer>
      </template>
    </section>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  background: rgba(6, 8, 10, 0.62);
}

.panel {
  width: 640px;
  max-width: calc(100vw - 80px);
  max-height: calc(100vh - 120px);
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px 14px;
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  background: var(--panel);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
  overflow: auto;
}

.head {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--accent);
}

.head h3 {
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: 600;
  color: var(--text);
}

.spacer {
  flex: 1;
}

.lede {
  margin: 0;
  font-size: var(--fs-md);
  line-height: 1.65;
  color: var(--muted);
}

.intro {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hint {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--line-strong);
  border-radius: 4px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: var(--fs-md);
}

.hint:focus {
  outline: none;
  border-color: var(--accent);
}

.privacy {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--dim);
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
}

.meta {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: var(--fs-sm);
  color: var(--muted);
}

.tag {
  padding: 1px 6px;
  border: 1px solid var(--line-strong);
  border-radius: 3px;
  color: var(--dim);
  font-size: var(--fs-xs);
}

.tree {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.branch-mark {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--line-strong);
  flex: 0 0 6px;
}

.name {
  flex: 1;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--panel-2);
  color: var(--text);
  font: inherit;
  font-size: var(--fs-md);
}

.name:focus {
  outline: none;
  border-color: var(--accent);
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0.55;
}

.row:hover .row-actions,
.row:focus-within .row-actions {
  opacity: 1;
}

.empty-tree {
  margin: 0;
  padding: 18px 14px;
  border: 1px dashed var(--line-strong);
  border-radius: 6px;
  font-size: var(--fs-sm);
  line-height: 1.6;
  color: var(--dim);
  text-align: center;
}

.templates {  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--muted);
}

.chip {
  padding: 3px 10px;
}

.foot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.hint-text {
  font-size: var(--fs-xs);
  color: var(--dim);
}

.banner {
  margin: 0;
  padding: 8px 10px;
  border-radius: 5px;
  font-size: var(--fs-sm);
  line-height: 1.6;
  border: 1px solid var(--line-strong);
}

.banner ul {
  margin: 4px 0 0;
  padding-left: 18px;
}

.banner.warn {
  border-color: var(--warn-line);
  background: var(--warn-bg);
  color: var(--warn-fg);
}

.banner.danger {
  border-color: var(--danger-line);
  background: var(--danger-bg);
  color: var(--danger-fg);
}
</style>
