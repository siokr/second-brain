<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import NavIcon from './NavIcon.vue'

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'pin'): void
}>()

const closeButton = ref<HTMLButtonElement | null>(null)
onMounted(() => void nextTick(() => closeButton.value?.focus()))
</script>

<template>
  <section class="properties-popover" data-test="editor-properties-popover" aria-label="条目属性">
    <header>
      <strong>属性</strong>
      <span class="actions">
        <button type="button" class="btn-ghost" data-test="properties-pin" title="固定到侧栏" @click="$emit('pin')">
          <NavIcon name="panel" :size="13" />固定到侧栏
        </button>
        <button ref="closeButton" type="button" class="btn-ghost close" data-test="properties-popover-close" aria-label="关闭属性" @click="emit('close')">
          <NavIcon name="close" :size="12" />
        </button>
      </span>
    </header>
    <div class="body"><slot /></div>
  </section>
</template>

<style scoped>
.properties-popover {
  position: absolute;
  z-index: 20;
  top: 54px;
  right: 16px;
  width: min(520px, calc(100% - 32px));
  max-height: calc(100% - 70px);
  overflow: auto;
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  background: var(--panel);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.18);
}
header { height: 36px; display: flex; align-items: center; justify-content: space-between; padding: 0 8px 0 12px; border-bottom: 1px solid var(--line); }
strong { font-size: var(--fs-sm); }
.actions { display: flex; align-items: center; gap: 4px; }
.actions button { height: 26px; display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-xs); }
.actions .close { width: 26px; justify-content: center; }
.body { padding: 6px 12px 12px; }
</style>
