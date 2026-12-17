<script setup lang="ts">
import { computed, watch } from 'vue'
import type { NavKey } from '../lib/nav'
import { PANEL_WIDTHS, usePanelWidth } from '../composables/usePanelWidth'
import PanelResizeHandle from './PanelResizeHandle.vue'

const props = defineProps<{ activeNav: NavKey }>()
const spec = computed(() => props.activeNav === 'memory' ? PANEL_WIDTHS.memory : PANEL_WIDTHS.auxiliary)
const { width, narrow, setWidth, commit, reset, syncSpec } = usePanelWidth(spec)
const renderedWidth = computed(() => narrow.value ? spec.value.min : width.value)
watch(() => props.activeNav, syncSpec)
</script>

<template>
  <aside class="side" data-test="workspace-sidebar" :style="{ width: renderedWidth + 'px' }"><slot /></aside>
  <PanelResizeHandle
    :model-value="width" :min="spec.min" :max="spec.max" :default-value="spec.defaultWidth"
    :disabled="narrow" label="调整功能侧栏宽度" data-test="sidebar-width-split"
    @update:model-value="setWidth" @commit="commit" @reset="reset"
  />
</template>

<style scoped>
.side { flex:0 0 auto;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--line);background:var(--bg);overflow:hidden }
</style>
