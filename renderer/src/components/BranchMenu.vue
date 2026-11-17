<script setup lang="ts">
import { nextTick, useId, useTemplateRef, watch } from 'vue'
import type { Branch } from '@shared/domain'
import { usePopover } from '../composables/usePopover'
import NavIcon from './NavIcon.vue'

const props = defineProps<{ branch: Branch; active: boolean }>()
const emit = defineEmits<{
  (event: 'update:active', active: boolean): void
  (event: 'create-child' | 'rename' | 'delete', branch: Branch): void
}>()

const id = useId()
const popup = useTemplateRef<HTMLElement>('popup')
const { open, style, openPopover, closePopover } = usePopover({
  align: 'end', popoverEl: popup, triggerEl: useTemplateRef<HTMLElement>('triggerEl'), closeWhenHidden: true
})
let focusLast = false

function items(): HTMLButtonElement[] {
  return Array.from(popup.value?.querySelectorAll<HTMLButtonElement>('button') ?? [])
}

watch(() => props.active, async (active) => {
  if (!active) {
    closePopover(false)
    return
  }
  openPopover()
  await nextTick()
  if (open.value) items().at(focusLast ? -1 : 0)?.focus()
  focusLast = false
})

watch(open, (visible) => {
  if (!visible) emit('update:active', false)
})

function onTriggerKey(event: KeyboardEvent): void {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  focusLast = event.key === 'ArrowUp'
  emit('update:active', true)
}

function onMenuKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.stopPropagation()
    if (event.key === 'Escape') event.preventDefault()
    closePopover()
    return
  }
  const buttons = items()
  const index = buttons.findIndex(button => button === document.activeElement)
  const positions: Record<string, number> = {
    ArrowDown: (index + 1) % buttons.length,
    ArrowUp: (index - 1 + buttons.length) % buttons.length,
    Home: 0,
    End: buttons.length - 1
  }
  if (!Object.hasOwn(positions, event.key)) return
  event.preventDefault()
  buttons[positions[event.key]]?.focus()
}

function choose(action: 'create-child' | 'rename' | 'delete'): void {
  closePopover()
  emit(action, props.branch)
}
</script>

<template>
  <button
    ref="triggerEl"
    type="button"
    class="btn-ghost tool-button branch-menu-trigger"
    data-test="branch-menu"
    :aria-label="`分支操作：${branch.name}`"
    title="分支操作"
    aria-haspopup="menu"
    :aria-expanded="open"
    :aria-controls="open ? id : undefined"
    @click.stop="emit('update:active', !open)"
    @keydown="onTriggerKey"
  >
    <NavIcon name="more" :size="14" />
  </button>

  <Teleport to="body">
    <div
      v-if="open"
      :id="id"
      ref="popup"
      class="ctl-menu branch-menu"
      data-test="branch-menu-popup"
      :style="style"
      role="menu"
      :aria-label="`分支操作：${branch.name}`"
      @keydown="onMenuKey"
    >
      <button type="button" class="ctl-menu-item" role="menuitem" tabindex="-1" @click="choose('create-child')">
        <NavIcon name="plus" :size="13" />新建子分支
      </button>
      <button type="button" class="ctl-menu-item" role="menuitem" tabindex="-1" @click="choose('rename')">
        <NavIcon name="pencil" :size="13" />重命名
      </button>
      <button type="button" class="ctl-menu-item btn-danger" role="menuitem" tabindex="-1" @click="choose('delete')">
        <NavIcon name="trash" :size="13" />删除
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.branch-menu-trigger {
  --tool-size: 24px;
}

.branch-menu .ctl-menu-item:hover:not(.btn-danger),
.branch-menu .ctl-menu-item:focus-visible:not(.btn-danger) {
  background: var(--opt-hover);
  color: var(--text);
}
</style>
