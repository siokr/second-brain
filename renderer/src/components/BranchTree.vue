<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NAME_MAX_CHARS, type Branch } from '@shared/domain'
import type { BranchNode } from '../lib/tree'
import BranchMenu from './BranchMenu.vue'
import NavIcon from './NavIcon.vue'

const props = defineProps<{
  nodes: BranchNode[]
  activeBranchId: string
  weights: Record<string, number>
  accent: string
  creating: boolean
  newName: string
  /**
   * panel = 侧栏里的 240px 竖排树（默认）
   * float = 浮层树内部，宽度交给容器，不画右边框、不显示自己的头
   * 只改外观，树的行为与渲染逻辑不变（U16：浮层复用这一份）
   */
  variant?: 'panel' | 'float'
}>()

const emit = defineEmits<{
  (event: 'select', branchId: string): void
  (event: 'toggle', branchId: string): void
  (event: 'move', payload: { branchId: string; parentId: string | null }): void
  (event: 'rename', payload: { branchId: string; name: string }): void
  (event: 'delete', branch: Branch): void
  (event: 'start-create', parentId?: string): void
  (event: 'cancel-create'): void
  (event: 'create', name: string): void
  (event: 'update:newName', value: string): void
}>()

const draggedId = ref('')
const dropTargetId = ref<string | null>(null)
const editingId = ref('')
const editingName = ref('')
const menuBranchId = ref('')
const newInput = ref<HTMLInputElement | null>(null)
const renameInput = ref<HTMLInputElement[]>([])

const isFloat = computed(() => props.variant === 'float')

function percent(branchId: string): string {
  return `${Math.round((props.weights[branchId] ?? 0) * 100)}%`
}

function onDragStart(branchId: string, event: DragEvent): void {
  draggedId.value = branchId
  event.dataTransfer?.setData('text/plain', branchId)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function dropOn(parentId: string | null): void {
  const branchId = draggedId.value
  draggedId.value = ''
  dropTargetId.value = null
  if (branchId) emit('move', { branchId, parentId })
}

function startRename(branch: Branch): void {
  editingId.value = branch.id
  editingName.value = branch.name
  void nextTick(() => {
    const input = renameInput.value[0]
    input?.focus()
    input?.select()
  })
}

function setMenu(branchId: string, open: boolean): void {
  if (open) menuBranchId.value = branchId
  else if (menuBranchId.value === branchId) menuBranchId.value = ''
}

watch(() => props.nodes, (nodes) => {
  if (!nodes.some(node => node.branch.id === menuBranchId.value)) menuBranchId.value = ''
})

function commitRename(): void {
  const branchId = editingId.value
  const name = editingName.value.trim()
  editingId.value = ''
  if (branchId && name) emit('rename', { branchId, name })
}

function onNewName(event: Event): void {
  emit('update:newName', (event.target as HTMLInputElement).value)
}

function submitCreate(event: Event): void {
  event.preventDefault()
  const name = props.newName.trim()
  if (name) emit('create', name)
}

/**
 * 新建分支时把焦点真的放进输入框。
 *
 * 只写 `autofocus` 不可靠：元素是 v-if 动态插入的，Chromium 只在解析文档时
 * 处理 autofocus，后插入的会被忽略。而**失焦提交的前提是先有焦点** ——
 * 没焦点时点别处不触发 blur，用户输完名字点别处，分支根本不会被创建。
 */
watch(
  () => props.creating,
  (creating) => {
    if (!creating) return
    void nextTick(() => {
      newInput.value?.focus()
      newInput.value?.select()
    })
  }
)

/** 按 Esc 时先失焦再触发 blur（keydown → blur），用标记挡住那次 blur，否则 Esc 反而会建出分支 */
let cancelled = false

function cancelCreate(): void {
  cancelled = true
  emit('cancel-create')
  requestAnimationFrame(() => {
    cancelled = false
  })
}

/**
 * 失焦时的规矩：有名字就建，没名字就收起（用户反馈 #14）。
 *
 * 和改名（`commitRename`）刻意保持一致 —— 同一棵树上的两个输入框，
 * 一个"点别处提交"、另一个"点别处丢掉"，用户没法形成肌肉记忆。
 */
function commitOrCancel(): void {
  if (cancelled) return
  const name = props.newName.trim()
  if (name) emit('create', name)
  else emit('cancel-create')
}
</script>

<template>
  <aside class="tree" :class="{ float: isFloat }">
    <div v-if="!isFloat" class="tree-head">
      <span>分支</span>
      <span class="head-right">
        <span class="hint">拖拽移动</span>
        <button type="button" class="btn-ghost tool-button add" title="新建分支（建在当前选中分支下）" @click="emit('start-create')">
          <NavIcon name="plus" :size="12" />
        </button>
      </span>
    </div>

    <form v-if="creating" class="new-row" @submit="submitCreate">
      <!-- 用户反馈 #14：点别处（blur）也要提交，规则与改名一致 -->
      <input
        ref="newInput"
        :value="newName"
        placeholder="新分支名（回车或点别处）"
        :maxlength="NAME_MAX_CHARS"
        @input="onNewName"
        @keydown.esc.prevent="cancelCreate"
        @blur="commitOrCancel"
      />
    </form>

    <div class="tree-body">
      <div
        v-for="node in nodes"
        :key="node.branch.id"
        class="row"
        :class="{
          on: node.branch.id === activeBranchId,
          dragging: draggedId === node.branch.id,
          target: dropTargetId === node.branch.id
        }"
        :style="{ '--role-accent': accent }"
        draggable="true"
        @dragstart="onDragStart(node.branch.id, $event)"
        @dragend="draggedId = ''"
        @dragover.prevent="dropTargetId = node.branch.id"
        @dragleave="dropTargetId = null"
        @drop.prevent.stop="dropOn(node.branch.id)"
        @click="emit('select', node.branch.id)"
        @contextmenu.prevent="setMenu(node.branch.id, true)"
      >
        <span v-for="level in node.depth" :key="level" class="guide" :class="{ last: node.isLast }" />

        <button
          v-if="node.hasChildren"
          type="button"
          class="btn-ghost tool-button chev"
          :class="{ open: !node.collapsed }"
          :title="node.collapsed ? '展开' : '收起'"
          :aria-expanded="!node.collapsed"
          @click.stop="emit('toggle', node.branch.id)"
        >
          <NavIcon name="chevron" :size="9" />
        </button>
        <span v-else class="chev leaf" />

        <input
          v-if="editingId === node.branch.id"
          ref="renameInput"
          v-model="editingName"
          class="rename"
          :maxlength="NAME_MAX_CHARS"
          @click.stop
          @contextmenu.stop
          @keydown.enter.prevent="commitRename"
          @keydown.esc.prevent="editingId = ''"
          @blur="commitRename"
        />
        <button
          v-else
          type="button"
          class="name"
          :aria-current="node.branch.id === activeBranchId ? 'true' : undefined"
        >{{ node.branch.name }}</button>

        <span v-if="node.branch.security !== 'public'" class="lock" title="加密分支"><NavIcon name="lock" :size="10" /></span>

        <span class="heat">
          <span class="track"><i :style="{ width: percent(node.branch.id) }" /></span>
        </span>

        <BranchMenu
          :branch="node.branch"
          :active="menuBranchId === node.branch.id"
          @update:active="setMenu(node.branch.id, $event)"
          @create-child="emit('start-create', $event.id)"
          @rename="startRename"
          @delete="emit('delete', $event)"
        />
      </div>

      <div
        class="row root-drop"
        :class="{ target: dropTargetId === '' }"
        @dragover.prevent="dropTargetId = ''"
        @dragleave="dropTargetId = null"
        @drop.prevent.stop="dropOn(null)"
      >
        <span class="root-label">拖到这里 = 移到顶层</span>
      </div>
    </div>
  </aside>
</template>

<style scoped>
/*
 * 面板里的分支树填满侧栏，**不再写死 240px**（用户反馈：分支块为什么定死大小）。
 * 原来写 `width: 240px; flex: 0 0 240px` 的后果是：侧栏一旦变宽，
 * 下面的条目列表跟着变宽，树却停在 240px，右边留一条空白 ——
 * 同一个栏里两个东西尺寸规则不一致，看着就是"没对齐"。
 */
.tree {
  width: 100%;
  flex: 1;
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bg);
}

/* 浮层内部：宽度交给容器，不重复画边框与表头 */
.tree.float {
  width: 100%;
  flex: 1;
  border-right: 0;
  background: var(--panel);
}

.tree-head {
  height: 30px;
  flex: 0 0 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-xs);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--dim);
  background: var(--panel);
}

.head-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.hint {
  letter-spacing: 0;
  text-transform: none;
  color: var(--dim);
  font-size: var(--fs-xs);
}

.add {
  --tool-size: 24px;
}

.new-row {
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
}

.new-row input {
  width: 100%;
  background: var(--panel-2);
  border: 1px solid var(--line-strong);
  border-radius: 3px;
  color: var(--text);
  font-size: var(--fs-md);
  padding: 4px 6px;
  outline: none;
}

.tree-body {
  flex: 1;
  overflow: auto;
  padding: 4px 0;
}

.row {
  height: 27px;
  display: flex;
  align-items: center;
  gap: 5px;
  padding-right: 10px;
  font-size: var(--fs-md);
  color: var(--muted);
  cursor: pointer;
  position: relative;
}

.row:hover {
  background: rgba(255, 255, 255, 0.03);
}

.row.on {
  background: color-mix(in srgb, var(--role-accent) 16%, transparent);
  color: var(--text);
}

.row.on::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--role-accent);
}

.row.target {
  outline: 1px dashed rgba(111, 191, 143, 0.6);
  outline-offset: -1px;
}

.row.dragging {
  opacity: 0.45;
}

.guide {
  flex: 0 0 13px;
  width: 13px;
  align-self: stretch;
  border-left: 1px solid var(--line);
  margin-left: 6px;
}

.guide.last {
  border-left-color: transparent;
  position: relative;
}

.guide.last::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 0;
  height: 50%;
  border-left: 1px solid var(--line);
}

.guide.last::after {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 12px;
  border-top: 1px solid var(--line);
}

.chev {
  --tool-size: 20px;
  width: var(--tool-size);
  flex: 0 0 var(--tool-size);
  display: grid;
  place-items: center;
  color: var(--dim);
  transition: transform 0.12s ease;
  padding: 0;
  line-height: 1;
}

.chev.open svg {
  transform: rotate(90deg);
}

.chev.leaf {
  color: transparent;
}

.chev.leaf::after {
  content: '·';
  color: var(--dim);
  font-size: var(--fs-lg);
}

.name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-md);
  text-align: left;
  padding: 0;
}

.row.on .name {
  color: var(--text);
  font-weight: 500;
}

.rename {
  flex: 1;
  min-width: 0;
  background: var(--panel-2);
  border: 1px solid var(--line-strong);
  border-radius: 3px;
  color: var(--text);
  font-size: var(--fs-md);
  padding: 1px 4px;
  outline: none;
}

.lock {
  font-size: var(--fs-xs);
  color: var(--warn);
  flex: 0 0 auto;
}

.heat {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
}

.track {
  width: 26px;
  height: 3px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.07);
  overflow: hidden;
  display: block;
}

.track i {
  display: block;
  height: 100%;
  background: var(--role-accent);
  opacity: 0.7;
}

.root-drop {
  margin: 6px 10px 0;
  height: 24px;
  border: 1px dashed var(--line-strong);
  border-radius: 3px;
  justify-content: center;
  font-size: var(--fs-xs);
  color: var(--dim);
}

.root-drop.target {
  border-color: rgba(111, 191, 143, 0.6);
  color: var(--ok);
}

.root-label {
  font-size: var(--fs-xs);
}
</style>
