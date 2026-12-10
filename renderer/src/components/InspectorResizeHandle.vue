<script setup lang="ts">
import { PANEL_WIDTHS } from '../composables/usePanelWidth'
import PanelResizeHandle from './PanelResizeHandle.vue'

defineProps<{ modelValue: number }>()
const emit = defineEmits<{
  (event: 'update:modelValue', value: number): void
  (event: 'commit', value: number): void
  (event: 'reset'): void
}>()
</script>

<template>
  <PanelResizeHandle
    class="inspector-width-split" :model-value :min="PANEL_WIDTHS.inspector.min" :max="PANEL_WIDTHS.inspector.max"
    :default-value="PANEL_WIDTHS.inspector.defaultWidth" :direction="-1" label="调整固定检查器宽度"
    data-test="inspector-width-split" @update:model-value="emit('update:modelValue', $event)" @commit="emit('commit', $event)" @reset="emit('reset')"
  />
</template>

<style scoped>
.inspector-width-split { position:absolute;top:0;bottom:0;right:calc(var(--inspector-w) - 3px) }
</style>
