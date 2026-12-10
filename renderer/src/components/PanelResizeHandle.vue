<script setup lang="ts">
import { onBeforeUnmount } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: number
  min: number
  max: number
  defaultValue: number
  label: string
  direction?: 1 | -1
  disabled?: boolean
}>(), { direction: 1, disabled: false })
const emit = defineEmits<{
  (event: 'update:modelValue', value: number): void
  (event: 'commit', value: number): void
  (event: 'reset'): void
}>()

let drag: { target: HTMLElement; pointerId: number; startX: number; startWidth: number } | null = null
const clamp = (value: number): number => Math.min(props.max, Math.max(props.min, Math.round(value)))

function finish(): void {
  if (!drag) return
  const { target, pointerId } = drag
  drag = null
  document.body.classList.remove('dragging-panel-width')
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerup', onEnd)
  window.removeEventListener('pointercancel', onEnd)
  target.removeEventListener('lostpointercapture', onEnd)
  if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
  emit('commit', props.modelValue)
}

function onDown(event: PointerEvent): void {
  if (props.disabled || drag || event.button !== 0) return
  const target = event.currentTarget as HTMLElement
  target.setPointerCapture(event.pointerId)
  drag = { target, pointerId: event.pointerId, startX: event.clientX, startWidth: props.modelValue }
  document.body.classList.add('dragging-panel-width')
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onEnd)
  window.addEventListener('pointercancel', onEnd)
  target.addEventListener('lostpointercapture', onEnd)
}

function onMove(event: PointerEvent): void {
  if (!drag || drag.pointerId !== event.pointerId) return
  emit('update:modelValue', clamp(drag.startWidth + (event.clientX - drag.startX) * props.direction))
}

function onEnd(event: PointerEvent): void {
  if (drag?.pointerId === event.pointerId) finish()
}

function onKey(event: KeyboardEvent): void {
  if (props.disabled) return
  let next: number | null = null
  const step = event.shiftKey ? 32 : 16
  if (event.key === 'ArrowLeft') next = props.modelValue - step * props.direction
  if (event.key === 'ArrowRight') next = props.modelValue + step * props.direction
  if (event.key === 'Home') next = props.min
  if (event.key === 'End') next = props.max
  if (next === null) return
  event.preventDefault()
  const value = clamp(next)
  emit('update:modelValue', value)
  emit('commit', value)
}

onBeforeUnmount(finish)
</script>

<template>
  <div
    class="panel-resize-handle"
    :class="{ disabled }"
    role="separator"
    aria-orientation="vertical"
    :aria-label="label"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuenow="modelValue"
    :aria-disabled="disabled || undefined"
    :tabindex="disabled ? -1 : 0"
    :title="`${label}；方向键调整，Shift 加速，双击复位`"
    @pointerdown.prevent="onDown"
    @keydown="onKey"
    @dblclick.prevent="emit('reset')"
  />
</template>

<style scoped>
.panel-resize-handle { position:relative;z-index:6;flex:0 0 7px;width:7px;margin-inline:-3px;cursor:ew-resize;touch-action:none;outline:none }
.panel-resize-handle::after { content:'';position:absolute;inset:0 3px;background:var(--line);transition:background .12s,box-shadow .12s }
.panel-resize-handle:hover::after,.panel-resize-handle:focus-visible::after { background:var(--accent);box-shadow:0 0 0 2px var(--accent-ring) }
.panel-resize-handle.disabled { display:none }
</style>
