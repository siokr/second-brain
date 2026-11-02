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
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Branch } from '@shared/domain'
import type { BranchNode } from '../lib/tree'
import { FLOAT_TREE_STYLE_KEY, type FloatTreeStyle } from '../lib/nav'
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
}>()

const style = ref<FloatTreeStyle>('vertical')
const pos = ref({ left: 24, top: 20 })
const shellEl = ref<HTMLElement | null>(null)
const drag = { active: false, offsetX: 0, offsetY: 0 }

const width = computed(() => (style.value === 'wide' ? 340 : 280))

onMounted(() => {
  const saved = window.localStorage.getItem(FLOAT_TREE_STYLE_KEY)
  if (saved === 'vertical' || saved === 'wide') style.value = saved
})

function setStyle(next: FloatTreeStyle): void {
  style.value = next
  window.localStorage.setItem(FLOAT_TREE_STYLE_KEY, next)
  // 拉宽后可能超出编辑器右边界，夹回来
  clampIntoParent()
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
})

onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onMove)
  window.removeEventListener('mouseup', onUp)
})
</script>

<template>
  <div
    v-if="open"
    ref="shellEl"
    class="float-tree"
    :style="{ left: pos.left + 'px', top: pos.top + 'px', width: width + 'px' }"
    role="dialog"
    aria-label="选择分支"
  >
    <div class="fh" @mousedown="onHeadDown">
      <span class="grip" aria-hidden="true"><NavIcon name="grip" :size="12" /></span>
      <span class="t">选择分支</span>

      <div class="styles" role="group" aria-label="浮层树显示样式">
        <button
          type="button"
          class="sbtn"
          :class="{ on: style === 'vertical' }"
          title="竖排（280px）"
          @click="setStyle('vertical')"
        >
          竖排
        </button>
        <button
          type="button"
          class="sbtn"
          :class="{ on: style === 'wide' }"
          title="拉宽（340px，长分支名完整显示）"
          @click="setStyle('wide')"
        >
          拉宽
        </button>
      </div>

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
        :creating="false"
        :new-name="''"
        @select="pick"
        @toggle="emit('toggle', $event)"
        @move="emit('move', $event)"
        @rename="emit('rename', $event)"
        @delete="emit('delete', $event)"
        @start-create="() => {}"
        @cancel-create="() => {}"
        @create="() => {}"
        @update:new-name="() => {}"
      />
    </div>
  </div>
</template>

<style scoped>
.float-tree {
  position: absolute;
  max-height: 460px;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.6);
  z-index: 70;
  overflow: hidden;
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
  font-size: 10px;
  letter-spacing: -2px;
  color: var(--dim);
}

.t {
  flex: 1;
  font-size: 11px;
  color: var(--muted);
}

.styles {
  display: flex;
  gap: 2px;
}

.sbtn {
  font-size: 9.5px;
  padding: 1px 6px;
  border-radius: 3px;
  border: 1px solid var(--line-strong);
  color: var(--dim);
}

.sbtn:hover {
  color: var(--text);
}

.sbtn.on {
  color: var(--accent);
  border-color: rgba(216, 166, 87, 0.45);
  background: rgba(216, 166, 87, 0.1);
}

.close {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 3px;
  color: var(--dim);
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
