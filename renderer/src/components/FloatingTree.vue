<script setup lang="ts">
/**
 * 浮层树（U16 的补充形态 C）。
 *
 * 切换式侧栏的固有缺口：列表模式下看不到树，「改分支」就无处下手。
 * 这里把 S2 已有的 BranchTree 组件整个搬过来复用（不重写渲染逻辑），
 * 包一层可拖动的窗口壳，选完即关。
 *
 * 内部样式可切换（竖排 / 拉宽），选择持久化到 localStorage。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Branch } from '@shared/domain'
import type { BranchNode } from '../lib/tree'
import { FLOAT_TREE_STYLE_KEY, type FloatTreeStyle } from '../lib/nav'
import { clamp } from '../lib/number'
import { readEnum, readJson, writeEnum, writeJson } from '../lib/storage'
import BranchTree from './BranchTree.vue'
import NavIcon from './NavIcon.vue'

const props = defineProps<{
  open: boolean
  nodes: BranchNode[]
  activeBranchId: string
  weights: Record<string, number>
  accent: string
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'select', branchId: string): void
  (event: 'toggle', branchId: string): void
  (event: 'move', payload: { branchId: string; parentId: string | null }): void
  (event: 'rename', payload: { branchId: string; name: string }): void
  (event: 'delete', branch: Branch): void
  (event: 'create', name: string, parentId: string | null): void
}>()

const style = ref<FloatTreeStyle>('vertical')
const pos = ref({ left: 24, top: 20 })
const shellEl = ref<HTMLElement | null>(null)
const drag = { active: false, offsetX: 0, offsetY: 0 }

/*
 * 尺寸可拖（用户反馈：「分支块为什么要定死大小」）。
 *
 * 原来：宽度只有 280 / 340 两档按钮，高度写死 `max-height: 460px`。
 * 结果同一个界面里，记忆栏的内容能拖、分支树不能，用户没法把长分支名拉宽看全。
 * 现在宽高都能拖，落 localStorage；两档按钮保留当"快捷尺寸"。
 */
const SIZE_KEY = 'second-brain:float-tree-size'
const MIN_W = 240
const MAX_W = 560
const MIN_H = 220
const MAX_H = 720

const size = ref({ width: 280, height: 380 })
const resize = { active: false, axis: 'se' as 'e' | 's' | 'se', startX: 0, startY: 0, w: 0, h: 0 }

function clampSize(width: number, height: number): { width: number; height: number } {
  return { height: clamp(height, MIN_H, MAX_H), width: clamp(width, MIN_W, MAX_W) }
}

function persistSize(): void {
  writeJson(SIZE_KEY, size.value)
}

onMounted(() => {
  style.value = readEnum<FloatTreeStyle>(FLOAT_TREE_STYLE_KEY, ['vertical', 'wide'], 'vertical')

  const saved = readJson(SIZE_KEY, (value) => {
    if (!value || typeof value !== 'object') return null
    const parsed = value as { width?: unknown; height?: unknown }
    if (!Number.isFinite(parsed.width) || !Number.isFinite(parsed.height)) return null
    return { width: Number(parsed.width), height: Number(parsed.height) }
  })
  size.value = saved ? clampSize(saved.width, saved.height) : { width: style.value === 'wide' ? 340 : 280, height: 380 }
})

function setStyle(next: FloatTreeStyle): void {
  style.value = next
  writeEnum(FLOAT_TREE_STYLE_KEY, next)
  /* 快捷尺寸只改宽度，高度保留用户拖过的值 */
  size.value = clampSize(next === 'wide' ? 340 : 280, size.value.height)
  persistSize()
  // 拉宽后可能超出编辑器右边界，夹回来
  clampIntoParent()
}

function startResize(event: MouseEvent, axis: 'e' | 's' | 'se'): void {
  resize.active = true
  resize.axis = axis
  resize.startX = event.clientX
  resize.startY = event.clientY
  resize.w = size.value.width
  resize.h = size.value.height
  event.preventDefault()
  event.stopPropagation()
}

function onResizeMove(event: MouseEvent): void {
  if (!resize.active) return
  const dx = event.clientX - resize.startX
  const dy = event.clientY - resize.startY
  size.value = clampSize(
    resize.axis === 's' ? resize.w : resize.w + dx,
    resize.axis === 'e' ? resize.h : resize.h + dy
  )
  clampIntoParent()
}

function endResize(): void {
  if (!resize.active) return
  resize.active = false
  persistSize()
}

/** 拖动范围限制在编辑器内，避免拖出视口再也点不到 */
function clampIntoParent(): void {
  const shell = shellEl.value
  const parent = shell?.offsetParent as HTMLElement | null
  if (!shell || !parent) return
  const maxLeft = Math.max(0, parent.clientWidth - shell.offsetWidth)
  const maxTop = Math.max(0, parent.clientHeight - 120)
  pos.value = {
    left: Math.min(Math.max(0, pos.value.left), maxLeft),
    top: Math.min(Math.max(0, pos.value.top), maxTop)
  }
}

/** 新建分支（用户反馈 #5）：浮层内自持状态，建完把新分支选中并关闭浮层 */
const creating = ref(false)
const newName = ref('')
const createParentId = ref<string | null>(null)

function startCreate(parentId = props.activeBranchId): void {
  createParentId.value = parentId || null
  creating.value = true
  newName.value = ''
}

function cancelCreate(): void {
  creating.value = false
  newName.value = ''
}

function onCreate(name: string): void {
  creating.value = false
  newName.value = ''
  emit('create', name, createParentId.value)
}

function onHeadDown(event: MouseEvent): void {
  // 只有落在标题栏空白处才拖；点关闭按钮不拖
  if ((event.target as HTMLElement).closest('button')) return
  const shell = shellEl.value
  if (!shell) return
  drag.active = true
  drag.offsetX = event.clientX - shell.getBoundingClientRect().left
  drag.offsetY = event.clientY - shell.getBoundingClientRect().top
  event.preventDefault()
}

function onMove(event: MouseEvent): void {
  if (!drag.active) return
  const parent = shellEl.value?.offsetParent as HTMLElement | null
  if (!parent || !shellEl.value) return
  const rect = parent.getBoundingClientRect()
  const nextLeft = event.clientX - rect.left - drag.offsetX
  const nextTop = event.clientY - rect.top - drag.offsetY
  pos.value = { left: Math.max(0, nextLeft), top: Math.max(0, nextTop) }
  clampIntoParent()
}

function onUp(): void {
  drag.active = false
}

function pick(branchId: string): void {
  emit('select', branchId)
  emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) clampIntoParent()
  }
)

onMounted(() => {
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
  window.addEventListener('mousemove', onResizeMove)
  window.addEventListener('mouseup', endResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onMove)
  window.removeEventListener('mouseup', onUp)
  window.removeEventListener('mousemove', onResizeMove)
  window.removeEventListener('mouseup', endResize)
})
</script>

<template>
  <div
    v-if="open"
    ref="shellEl"
    class="float-tree"
    :style="{
      left: pos.left + 'px',
      top: pos.top + 'px',
      width: size.width + 'px',
      height: size.height + 'px'
    }"
    role="dialog"
    aria-label="选择分支"
  >
    <div class="fh" @mousedown="onHeadDown">
      <span class="grip" aria-hidden="true"><NavIcon name="grip" :size="12" /></span>
      <span class="t">选择分支</span>

      <div class="styles" role="group" aria-label="浮层树显示样式">
        <button
          type="button"
          class="ctl-btn sbtn"
          :class="{ on: style === 'vertical' }"
          title="竖排（280px）"
          @click="setStyle('vertical')"
        >
          竖排
        </button>
        <button
          type="button"
          class="ctl-btn sbtn"
          :class="{ on: style === 'wide' }"
          title="拉宽（340px，长分支名完整显示）"
          @click="setStyle('wide')"
        >
          拉宽
        </button>
      </div>

      <!--
        新建分支（用户反馈 #5）。浮层树本来就有 BranchTree 的新建表单，
        只是浮层模式隐藏了树头、也就带走了那个 + 号，于是"空白编辑块唤出的
        分支面板里点不出新分支"。这里给浮层补一个入口。
        `@mousedown.stop` 是必须的：头栏整条在拖拽区里，不拦住会把点击当成拖动。
      -->
      <button
        type="button"
        class="ctl-btn add"
        data-test="float-add-branch"
        title="新建分支（建在当前选中分支下）"
        @mousedown.stop
        @click.stop="startCreate()"
      >
        <NavIcon name="plus" :size="12" />
      </button>

      <button type="button" class="close" title="关闭（Esc）" aria-label="关闭" @click="emit('close')">
        <NavIcon name="close" :size="12" />
      </button>
    </div>

    <div class="fb">
      <BranchTree
        variant="float"
        :nodes="nodes"
        :active-branch-id="activeBranchId"
        :weights="weights"
        :accent="accent"
        :creating="creating"
        :new-name="newName"
        @select="pick"
        @toggle="emit('toggle', $event)"
        @move="emit('move', $event)"
        @rename="emit('rename', $event)"
        @delete="emit('delete', $event)"
        @start-create="startCreate"
        @cancel-create="cancelCreate"
        @create="onCreate"
        @update:new-name="newName = $event"
      />
    </div>

    <!-- 三条拖拽边：右 / 下 / 右下角。尺寸落 localStorage，下次打开还是这么大 -->
    <span class="rz rz-e" data-test="float-resize-e" @mousedown="startResize($event, 'e')" />
    <span class="rz rz-s" data-test="float-resize-s" @mousedown="startResize($event, 's')" />
    <span class="rz rz-se" data-test="float-resize-se" @mousedown="startResize($event, 'se')" />
  </div>
</template>

<style scoped>
.float-tree {
  position: absolute;
  /* 尺寸由 size 决定（可拖），不再写死 max-height: 460px */
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6);
  z-index: 70;
  overflow: hidden;
}

/*
 * 拖拽把手：视觉上几乎不可见，但鼠标移上去能看出来 ——
 * 完全看不见的话用户不知道这里能拖，画一条常驻边框又太吵。
 */
.rz {
  position: absolute;
  z-index: 2;
}

.rz-e {
  top: 32px;
  right: 0;
  bottom: 10px;
  width: 5px;
  cursor: ew-resize;
}

.rz-s {
  left: 10px;
  right: 10px;
  bottom: 0;
  height: 5px;
  cursor: ns-resize;
}

.rz-se {
  right: 0;
  bottom: 0;
  width: 12px;
  height: 12px;
  cursor: nwse-resize;
}

.rz-e:hover,
.rz-s:hover,
.rz-se:hover {
  background: var(--accent-ring);
}

.fh {
  height: 32px;
  flex: 0 0 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px 0 10px;
  border-bottom: 1px solid var(--line);
  background: var(--panel-2);
  cursor: move;
  user-select: none;
}

.grip {
  font-size: var(--fs-xs);
  letter-spacing: -2px;
  color: var(--dim);
}

.t {
  flex: 1;
  font-size: var(--fs-sm);
  color: var(--muted);
}

.styles {
  display: flex;
  gap: 2px;
}

/* 材质来自 .ctl-btn；这里只留尺寸与选中态 */
.sbtn {
  font-size: var(--fs-xs);
  padding: 3px 9px;
}

.sbtn.on {
  color: var(--accent);
  border-color: var(--accent-line);
  background: var(--accent-faint);
}

.close {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: var(--ctl-radius);
  color: var(--muted);
  cursor: pointer;
}

.close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text);
}

.fb {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
</style>
