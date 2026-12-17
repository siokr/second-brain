<script setup lang="ts">
import { PANEL_WIDTHS, usePanelWidth } from '../composables/usePanelWidth'
import InspectorResizeHandle from './InspectorResizeHandle.vue'

defineProps<{ inspectorVisible: boolean; graph: boolean }>()
const { width, setWidth, commit, reset } = usePanelWidth(PANEL_WIDTHS.inspector)
</script>

<template>
  <main class="center" :class="{ 'insp-open': inspectorVisible && !graph }" :style="{ '--inspector-w': width + 'px' }">
    <slot />
    <InspectorResizeHandle v-if="inspectorVisible && !graph" :model-value="width" @update:model-value="setWidth" @commit="commit" @reset="reset" />
  </main>
</template>

<style scoped>
.center { flex:1;min-width:0;display:flex;min-height:0;position:relative }
.center.insp-open { padding-right:var(--inspector-w) }
</style>
