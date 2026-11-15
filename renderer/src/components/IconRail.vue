<script setup lang="ts">
/**
 * 左侧功能导航。
 *
 * 从"角色切换"改成"模式切换"：VS Code 的 Activity Bar 放的是模式不是过滤器，
 * 角色本质是过滤器，改由命令面板（Ctrl+K）承担（U15）。
 */
import { computed, ref } from 'vue'
import type { Role } from '@shared/domain'
import { roleColor, roleInitial } from '../lib/colors'
import { NAV_ITEMS, type NavKey } from '../lib/nav'
import { readBool, writeBool } from '../lib/storage'
import NavIcon from './NavIcon.vue'

const props = defineProps<{
  activeNav: NavKey
  activeRole: Role | null
}>()

const emit = defineEmits<{
  (event: 'select-nav', key: NavKey): void
  (event: 'open-settings'): void
  (event: 'open-palette'): void
}>()

const avatarStyle = computed(() =>
  props.activeRole ? { background: roleColor(props.activeRole) } : undefined
)

const avatarLetter = computed(() => (props.activeRole ? roleInitial(props.activeRole) : '?'))
const roleTitle = computed(() =>
  props.activeRole ? `切换角色（Ctrl+K）· 当前 ${props.activeRole.name}` : '新建或选择角色（Ctrl+K）'
)

const groups = [NAV_ITEMS.slice(0, 1), NAV_ITEMS.slice(1, 3), NAV_ITEMS.slice(3)]
const NAV_OPEN_KEY = 'second-brain:nav-expanded'
const expanded = ref(readBool(NAV_OPEN_KEY, true))
const toggleLabel = computed(() => expanded.value ? '收起功能导航' : '展开功能导航')

function toggleExpanded(): void {
  expanded.value = !expanded.value
  writeBool(NAV_OPEN_KEY, expanded.value)
}
</script>

<template>
  <nav class="rail" :class="{ expanded }" aria-label="功能导航">
    <button
      type="button"
      class="nav-btn nav-toggle"
      data-test="nav-toggle"
      :title="toggleLabel"
      :aria-label="toggleLabel"
      :aria-expanded="expanded"
      @click="toggleExpanded"
    >
      <span class="nav-symbol"><NavIcon name="chevron" /></span>
    </button>

    <template v-for="(group, index) in groups" :key="index">
      <div v-if="index > 0" class="sep" />
      <button
        v-for="item in group"
        :key="item.key"
        type="button"
        class="nav-btn"
        :class="{ on: activeNav === item.key }"
        :data-nav="item.key"
        :title="item.label"
        :aria-label="item.label"
        :aria-current="activeNav === item.key ? 'page' : undefined"
        @click="emit('select-nav', item.key)"
      >
        <span class="nav-symbol"><NavIcon :name="item.icon" /></span>
        <span class="nav-label">{{ item.label }}</span>
      </button>
    </template>

    <div class="spacer" />

    <button type="button" class="nav-btn" title="设置" @click="emit('open-settings')">
      <span class="nav-symbol"><NavIcon name="settings" /></span>
      <span class="nav-label">设置</span>
    </button>

    <button
      type="button"
      class="avatar-btn"
      :title="roleTitle"
      :aria-label="roleTitle"
      aria-haspopup="dialog"
      data-test="role-avatar"
      @click="emit('open-palette')"
    >
      <span class="nav-symbol"><span class="avatar" :style="avatarStyle">{{ avatarLetter }}</span></span>
      <span class="nav-label">{{ activeRole?.name ?? '选择角色' }}</span>
    </button>
  </nav>
</template>

<style scoped>
.rail {
  --nav-inset: 6px;
  --nav-symbol-w: calc(var(--nav-collapsed-w) - 2 * var(--nav-inset) - 1px);
  --nav-width: var(--nav-collapsed-w);
  width: var(--nav-width);
  flex: 0 0 var(--nav-width);
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding: 8px var(--nav-inset);
  gap: calc(var(--icon-size) / 4);
  background: var(--panel);
}

.rail.expanded {
  --nav-width: var(--nav-expanded-w);
}

.nav-btn,
.avatar-btn {
  position: relative;
  min-width: 0;
  height: var(--nav-row-h);
  flex: 0 0 var(--nav-row-h);
  border-radius: 4px;
  display: flex;
  align-items: center;
  padding: 0;
  text-align: left;
  color: var(--dim);
}

.nav-symbol {
  flex: 0 0 var(--nav-symbol-w);
  display: grid;
  place-items: center;
}

.nav-label {
  display: none;
}

.expanded .nav-label {
  display: block;
  min-width: 0;
  padding-right: var(--nav-inset);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-toggle {
  width: var(--nav-symbol-w);
}

.expanded .nav-toggle .nav-symbol {
  transform: rotate(180deg);
}

.nav-btn:hover,
.avatar-btn:hover {
  background: var(--panel-2);
  color: var(--text);
}

.nav-btn.on {
  color: var(--text);
}

/* 选中态：左侧 2px 竖条 */
.nav-btn.on::before {
  content: '';
  position: absolute;
  left: calc(-1 * var(--nav-inset));
  top: 20%;
  bottom: 20%;
  width: 2px;
  border-radius: 2px;
  background: var(--accent);
}

.sep {
  flex: 0 0 1px;
  background: var(--line);
  margin: calc(var(--icon-size) / 4) calc(var(--nav-inset) / 2);
}

.spacer {
  flex: 1;
}

.avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: var(--fs-sm);
  font-weight: 600;
  color: #0e1013;
  background: var(--line-strong);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08) inset;
}
</style>
