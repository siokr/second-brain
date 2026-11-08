<script setup lang="ts">
/**
 * 侧栏里的三个单一面板（搜索 / 导出 / 保险库）。
 *
 * ## 为什么单独成文件
 *
 * App.vue 涨到 35KB，其中侧栏这一串 `v-if` 链占了很大一块：每个面板都是
 * 「一个头 + 一个组件 + 1~2 个事件」。这些面板彼此没有耦合，也不影响
 * 记忆栏（它有自己的 MemorySidebar），属于"换个导航项就换一个面板"的纯映射。
 *
 * 拆出去之后 App.vue 只剩「记忆栏 / 关系视图 / 这三个」三种情况在切，
 * 读的人不用在 700 行模板里找侧栏逻辑。
 *
 * ## 为什么不连记忆栏一起
 *
 * 记忆栏需要几十个 props 和事件（分支树 + 列表 + 树折叠状态），
 * 硬塞进来会让这个文件变成新的 App.vue。
 */
import type { NavKey } from '../lib/nav'
import SearchPanel from './SearchPanel.vue'
import ExportPanel from './ExportPanel.vue'
import VaultPanel from './VaultPanel.vue'

defineProps<{
  /** 只允许这三个值：其它导航项由 App.vue 自己渲染 */
  nav: NavKey
}>()

const emit = defineEmits<{
  (event: 'open-entry', entryId: string, branchId: string): void
  (event: 'changed'): void
}>()
</script>

<template>
  <div class="panel-body">
    <template v-if="nav === 'search'">
      <div class="panel-head"><span class="label">搜索</span></div>
      <SearchPanel @open-entry="(entryId: string, branchId: string) => emit('open-entry', entryId, branchId)" />
    </template>

    <template v-else-if="nav === 'export'">
      <div class="panel-head"><span class="label">导出</span></div>
      <ExportPanel @changed="emit('changed')" />
    </template>

    <template v-else-if="nav === 'vault'">
      <div class="panel-head"><span class="label">保险库</span></div>
      <VaultPanel @changed="emit('changed')" />
    </template>
  </div>
</template>

<style scoped>
.panel-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* 与 App.vue 里 .side-head 保持同样的外观：一行小标题 + 下面接内容 */
.panel-head {
  flex: 0 0 32px;
  height: 32px;
  display: flex;
  align-items: center;
  padding: 0 10px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

.label {
  font-size: var(--fs-xs);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--dim);
}
</style>
