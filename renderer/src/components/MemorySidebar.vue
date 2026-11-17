<script setup lang="ts">
/** 记忆栏同时显示分支树与当前分支的条目列表，并记住分隔条位置。 */
import { computed, onBeforeUnmount, ref } from 'vue'
import type { Branch } from '@shared/domain'
import type { BranchNode } from '../lib/tree'
import { readNumber, writeNumber } from '../lib/storage'
import BranchTree from './BranchTree.vue'

const props = defineProps<{
  nodes: BranchNode[]
  activeBranchId: string
  weights: Record<string, number>
  accent: string
  creating: boolean
  newName: string
}>()

const emit = defineEmits<{
  (event: 'select', branchId: string): void
  (event: 'toggle', branchId: string): void
  (event: 'move', payload: { branchId: string; parentId: string | null }): void
  (event: 'rename', payload: { branchId: string; name: string }): void
  (event: 'delete', branch: Branch): void
  (event: 'start-create', parentId?: string): void
  (event: 'cancel-create'): void
  (event: 'update:new-name', value: string): void
  (event: 'create', name: string): void
}>()

const HEIGHT_KEY = 'second-brain:mem-tree-height'
const MIN_H = 160
const MAX_H = 560
const DEFAULT_H = 280

const treeHeight = ref(readNumber(HEIGHT_KEY, DEFAULT_H, MIN_H, MAX_H))
const treePart = ref<HTMLElement | null>(null)

let drag: { target: HTMLElement; pointerId: number; startY: number; startH: number } | null = null

function selectTreeBranch(branchId: string): void {
  if (branchId !== props.activeBranchId) emit('select', branchId)
}

function onSplitDown(event: PointerEvent): void {
  if (drag || event.button !== 0) return
  const target = event.currentTarget as HTMLElement
  target.setPointerCapture(event.pointerId)
  // 矮窗口会压缩分支区，拖动从当前可见高度开始。
  const startH = treePart.value?.getBoundingClientRect().height ?? treeHeight.value
  drag = { target, pointerId: event.pointerId, startY: event.clientY, startH }
  document.body.classList.add('dragging-split')
  window.addEventListener('pointermove', onSplitMove)
  window.addEventListener('pointerup', onSplitEnd)
  window.addEventListener('pointercancel', onSplitEnd)
  target.addEventListener('lostpointercapture', onSplitEnd)
}

function onSplitMove(event: PointerEvent): void {
  if (!drag || drag.pointerId !== event.pointerId) return
  const next = drag.startH + (event.clientY - drag.startY)
  /* 上下都留出余量：树不能高到把列表挤没，也不能低到只剩一行 */
  treeHeight.value = Math.min(MAX_H, Math.max(MIN_H, Math.round(next)))
}

function onSplitEnd(event: PointerEvent): void {
  if (drag?.pointerId === event.pointerId) finishSplitDrag()
}

function finishSplitDrag(): void {
  if (!drag) return
  const { target, pointerId } = drag
  drag = null
  document.body.classList.remove('dragging-split')
  window.removeEventListener('pointermove', onSplitMove)
  window.removeEventListener('pointerup', onSplitEnd)
  window.removeEventListener('pointercancel', onSplitEnd)
  target.removeEventListener('lostpointercapture', onSplitEnd)
  if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  writeNumber(HEIGHT_KEY, treeHeight.value)
}

onBeforeUnmount(finishSplitDrag)

const treeStyle = computed(() => ({ height: `${treeHeight.value}px` }))
</script>

<template>
  <div class="mem">
    <div ref="treePart" class="tree-part" :style="treeStyle" data-test="mem-tree">
      <BranchTree
        :nodes="nodes"
        :active-branch-id="activeBranchId"
        :weights="weights"
        :accent="accent"
        :creating="creating"
        :new-name="newName"
        @select="selectTreeBranch"
        @toggle="emit('toggle', $event)"
        @move="emit('move', $event)"
        @rename="emit('rename', $event)"
        @delete="emit('delete', $event)"
        @start-create="emit('start-create', $event)"
        @cancel-create="emit('cancel-create')"
        @update:new-name="emit('update:new-name', $event)"
        @create="emit('create', $event)"
      />
    </div>

    <div
      class="split"
      data-test="mem-split"
      title="拖动调整分支树的高度"
      @pointerdown.prevent="onSplitDown"
    />

    <div class="list-part">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.mem {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.tree-part {
  flex: 0 1 auto;
  min-height: 0;
  display: flex;
  border-bottom: 1px solid var(--line);
}

/* 分界线：5px 命中区，悬停才显形 —— 平时不吵，需要时看得见 */
.split {
  flex: 0 0 5px;
  margin: -2px 0 0;
  cursor: ns-resize;
  touch-action: none;
  background: transparent;
  position: relative;
  z-index: 3;
}

.split:hover {
  background: var(--accent-ring);
}

.list-part {
  flex: 1;
  min-height: 160px;
  display: flex;
}
</style>
