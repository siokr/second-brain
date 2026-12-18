<script setup lang="ts">
/**
 * 内联 SVG 图标表（S4.6）。
 *
 * 为什么不用 ⚙ ⋯ ▣ ▶ 这类字符：字符图标在不同字体下宽高、基线、粗细都不一样，
 * 而且 DPI 变化时会糊。统一 16×16 viewBox + 1.4 描边，跨平台稳定。
 *
 * 尺寸规则（S14b）：
 * - **不传 `size`** → 跟随设置里的「左栏图标大小」（CSS 变量 `--icon-size`）。
 *   左栏那几个导航图标就属于这一档：用户要把它们调大调小。
 * - **传了 `size`** → 固定像素，用内联样式写死。这些是趴在按钮/行尾的
 *   小图标（12、8 之类），跟着放大只会把版式撑坏。
 */
import type { NavIconName } from '../lib/nav'

const props = defineProps<{
  name: NavIconName
  size?: number
}>()
</script>

<template>
  <svg
    class="nav-icon"
    :style="props.size ? { width: `${props.size}px`, height: `${props.size}px` } : undefined"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.4"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <!-- 记忆：条目列表 -->
    <template v-if="name === 'memory'">
      <path d="M2.5 3.5h11M2.5 8h11M2.5 12.5h7" />
    </template>

    <!-- 分支树 -->
    <template v-else-if="name === 'tree'">
      <path d="M3 2.5v8a2 2 0 0 0 2 2h2M3 6.5h4M9 8.5h4M9 13h4" />
      <circle cx="9" cy="8.5" r="1.2" />
      <circle cx="9" cy="13" r="1.2" />
      <circle cx="3" cy="2.5" r="1.2" />
    </template>

    <!-- 搜索（S11） -->
    <template v-else-if="name === 'search'">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </template>

    <!-- 关系视图（S12） -->
    <template v-else-if="name === 'graph'">
      <circle cx="4" cy="4" r="1.8" />
      <circle cx="12" cy="5" r="1.8" />
      <circle cx="7" cy="12" r="1.8" />
      <path d="M5.6 4.6 10.2 5M4.8 5.6 6.4 10.4M10.8 6.4 8 10.6" />
    </template>

    <!-- 保险库（S8） -->
    <template v-else-if="name === 'vault'">
      <rect x="2.5" y="6.5" width="11" height="8" rx="1.5" />
      <path d="M5.5 6.5V4.8a2.5 2.5 0 0 1 5 0v1.7" />
    </template>

    <!-- 导出（S9） -->
    <template v-else-if="name === 'export'">
      <path d="M8 10V2M8 2 5 5M8 2l3 3M2.5 12.5h11" />
    </template>

    <!-- 统计（S23D）：柱状图 -->
    <template v-else-if="name === 'stats'">
      <path d="M2.5 13.5h11" />
      <path d="M4.5 13V9.2M8 13V4.2M11.5 13V7" />
    </template>

    <!-- 设置 -->
    <template v-else-if="name === 'settings'">
      <circle cx="8" cy="8" r="2.2" />
      <path
        d="M8 1.5v1.6M8 12.9v1.6M14.5 8h-1.6M3.1 8H1.5M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1M12.6 12.6l-1.1-1.1M4.5 4.5 3.4 3.4"
      />
    </template>

    <!-- 树展开三角 -->
    <template v-else-if="name === 'chevron'">
      <path d="M6 3.5 10.5 8 6 12.5" stroke-width="2" />
    </template>

    <template v-else-if="name === 'plus'">
      <path d="M8 3.5v9M3.5 8h9" stroke-width="1.7" />
    </template>

    <template v-else-if="name === 'close'">
      <path d="M4 4l8 8M12 4l-8 8" stroke-width="1.6" />
    </template>

    <!-- ⋯ 更多 -->
    <template v-else-if="name === 'more'">
      <circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none" />
    </template>

    <!-- inspector 开关：右侧面板 -->
    <template v-else-if="name === 'panel'">
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M10 3v10" />
    </template>

    <template v-else-if="name === 'pencil'">
      <path d="M11.2 2.8 13.2 4.8 5.6 12.4 3 13l.6-2.6z" />
    </template>

    <template v-else-if="name === 'trash'">
      <path d="M2.8 4.5h10.4M6 4.5V3h4v1.5M4.2 4.5l.6 8.2h6.4l.6-8.2" />
    </template>

    <template v-else-if="name === 'ai'">
      <path d="M8 2.2 9.6 6l3.8 1.6-3.8 1.6L8 13l-1.6-3.8L2.6 7.6 6.4 6z" />
    </template>

    <template v-else-if="name === 'import'">
      <path d="M8 2.5v7M8 9.5 5 6.5M8 9.5l3-3M2.5 12.5h11" />
    </template>

    <!-- 加密分支的锁 -->
    <template v-else-if="name === 'lock'">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.2" />
      <path d="M5.6 7V5.2a2.4 2.4 0 0 1 4.8 0V7" />
    </template>

    <!-- 保险库未加密 -->
    <template v-else-if="name === 'unlocked'">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.2" />
      <path d="M5.6 7V5.2a2.4 2.4 0 0 1 4.4-1.3" />
    </template>

    <!-- 浮层树拖动把手 -->
    <template v-else-if="name === 'grip'">
      <circle cx="6" cy="4.5" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="10" cy="4.5" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="6" cy="8" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="10" cy="8" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="6" cy="11.5" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="10" cy="11.5" r="0.9" fill="currentColor" stroke="none" />
    </template>
  </svg>
</template>

<style scoped>
.nav-icon {
  flex: 0 0 auto;
  display: block;
  /* 没传 size 时走这里：跟随「左栏图标大小」设置 */
  width: var(--icon-size, 17px);
  height: var(--icon-size, 17px);
}
</style>
