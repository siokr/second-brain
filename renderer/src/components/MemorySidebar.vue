<script setup lang="ts">
/**
 * 记忆栏（#9 合并后）：上面是可折叠的分支树，下面是条目列表。
 *
 * ## 为什么合并
 *
 * 「分支树」和「记忆」是同一个轴上的两种视图（分支 → 它的条目），
 * 之前做成两个互斥的导航项，代价是"换个分支看看它有哪些条目"要点三次、
 * 切两次面板，而且换完还得记得自己在哪一栏。
 *
 * ## 为什么树默认折叠
 *
 * 整理分支（建 / 改名 / 移动）是低频操作，翻条目是高频。
 * 常驻一棵树等于拿高频的屏幕空间补贴低频操作。所以默认收起成
 * 列表顶部那条面包屑，点右侧箭头才展开；**点完分支自动收起**，
 * 因为用户下一步一定是看条目。
 *
 * 展开状态刻意**不持久化**（每次都从折叠开始）：自动收起 + 持久化
 * 会变成"上次展开过，这次一进来就占掉一半侧栏"，与默认折叠的意图相反。
 * 但**拖过的高度要记住** —— 那是用户对"我一般想看多高的树"的表态。
 */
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
  /** 树是否展开（由父组件持有，因为"点分支后自动收起"要和切分支在同一个动作里做） */
  expanded: boolean
  creating: boolean
  newName: string
}>()

const emit = defineEmits<{
  (event: 'select', branchId: string): void
  (event: 'toggle', branchId: string): void
  (event: 'move', payload: { branchId: string; parentId: string | null }): void
  (event: 'rename', payload: { branchId: string; name: string }): void
  (event: 'delete', branch: Branch): void
  (event: 'start-create'): void
  (event: 'cancel-create'): void
  (event: 'update:new-name', value: string): void
  (event: 'create', name: string): void
}>()

const HEIGHT_KEY = 'second-brain:mem-tree-height'
const MIN_H = 160
const MAX_H = 560
const DEFAULT_H = 280

const treeHeight = ref(readNumber(HEIGHT_KEY, DEFAULT_H, MIN_H, MAX_H))

const drag = { active: false, startY: 0, startH: 0 }

function onSplitDown(event: PointerEvent): void {
  drag.active = true
  drag.startY = event.clientY
  drag.startH = treeHeight.value
  ;(event.target as HTMLElement).setPointerCapture?.(event.pointerId)
  document.body.classList.add('dragging-split')
  window.addEventListener('pointermove', onSplitMove)
  window.addEventListener('pointerup', onSplitUp)
}

function onSplitMove(event: PointerEvent): void {
  if (!drag.active) return
  const next = drag.startH + (event.clientY - drag.startY)
  /* 上下都留出余量：树不能高到把列表挤没，也不能低到只剩一行 */
  treeHeight.value = Math.min(MAX_H, Math.max(MIN_H, Math.round(next)))
}

function onSplitUp(): void {
  if (!drag.active) return
  drag.active = false
  document.body.classList.remove('dragging-split')
  window.removeEventListener('pointermove', onSplitMove)
  window.removeEventListener('pointerup', onSplitUp)
  writeNumber(HEIGHT_KEY, treeHeight.value)
}

onBeforeUnmount(() => {
  document.body.classList.remove('dragging-split')
  window.removeEventListener('pointermove', onSplitMove)
  window.removeEventListener('pointerup', onSplitUp)
})

const treeStyle = computed(() => ({ height: `${treeHeight.value}px` }))
</script>

<template>
  <div class="mem">
    <div v-if="expanded" class="tree-part" :style="treeStyle" data-test="mem-tree">
      <BranchTree
        :nodes="nodes"
        :active-branch-id="activeBranchId"
        :weights="weights"
        :accent="accent"
        :creating="creating"
        :new-name="newName"
        @select="emit('select', $event)"
        @toggle="emit('toggle', $event)"
        @move="emit('move', $event)"
        @rename="emit('rename', $event)"
        @delete="emit('delete', $event)"
        @start-create="emit('start-create')"
        @cancel-create="emit('cancel-create')"
        @update:new-name="emit('update:new-name', $event)"
        @create="emit('create', $event)"
      />
    </div>

    <div
      v-if="expanded"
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
  flex: 0 0 auto;
  min-height: 0;
  display: flex;
  border-bottom: 1px solid var(--line);
}

/* 分界线：5px 命中区，悬停才显形 —— 平时不吵，需要时看得见 */
.split {
  flex: 0 0 5px;
  margin: -2px 0 0;
  cursor: ns-resize;
  background: transparent;
  position: relative;
  z-index: 3;
}

.split:hover {
  background: rgba(216, 166, 87, 0.35);
}

.list-part {
  flex: 1;
  min-height: 0;
  display: flex;
}
</style>
