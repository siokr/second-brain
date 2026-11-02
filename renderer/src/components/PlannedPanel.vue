<script setup lang="ts">
/**
 * 计划中面板（U18）。
 *
 * S8/S9/S11/S12 的图标现在就显示，但点了不是 alert、也不是禁用，
 * 而是打开这个说明面板：这是哪个切片、做什么、什么时候来。
 * 比一句「未实现」诚实。
 */
import { computed } from 'vue'
import { NAV_ITEMS, type NavKey } from '../lib/nav'
import NavIcon from './NavIcon.vue'

const props = defineProps<{
  navKey: NavKey
}>()

const item = computed(() => NAV_ITEMS.find((entry) => entry.key === props.navKey) ?? NAV_ITEMS[0]!)
</script>

<template>
  <div class="planned">
    <span class="badge">{{ item.slice ?? '已可用' }}</span>
    <NavIcon :name="item.icon" :size="22" class="glyph" />
    <h3>{{ item.label }}</h3>
    <p>{{ item.detail }}</p>
    <p class="foot">M1 功能清单已冻结，新需求一律进 M2（AGENTS §5）。</p>
  </div>
</template>

<style scoped>
.planned {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 30px 22px;
  text-align: center;
}

.badge {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--warn);
  border: 1px solid rgba(217, 140, 95, 0.4);
  border-radius: 3px;
  padding: 2px 7px;
}

.glyph {
  color: var(--dim);
  margin-top: 2px;
}

h3 {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

p {
  font-size: 11px;
  line-height: 1.8;
  color: var(--muted);
  max-width: 240px;
}

.foot {
  font-size: 10px;
  color: var(--dim);
  margin-top: 4px;
}
</style>
