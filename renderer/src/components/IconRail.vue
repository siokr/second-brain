<script setup lang="ts">
/**
 * 左栏 56px 功能导航（U14）。
 *
 * 从"角色切换"改成"模式切换"：VS Code 的 Activity Bar 放的是模式不是过滤器，
 * 角色本质是过滤器，改由命令面板（Ctrl+K）承担（U15）。
 *
 * 计划中的图标（S8/S9/S11/S12）现在就显示，暗色 + 右上角小点，
 * 点了打开说明面板而不是弹窗（U18）。
 */
import { computed } from 'vue'
import type { Role } from '@shared/domain'
import { roleColor, roleInitial } from '../lib/colors'
import { NAV_ITEMS, type NavKey } from '../lib/nav'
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
</script>

<template>
  <nav class="rail" aria-label="功能导航">
    <button
      v-for="item in NAV_ITEMS.slice(0, 2)"
      :key="item.key"
      type="button"
      class="nav-btn"
      :class="{ on: activeNav === item.key }"
      :data-nav="item.key"
      :title="item.label"
      :aria-current="activeNav === item.key ? 'page' : undefined"
      @click="emit('select-nav', item.key)"
    >
      <NavIcon :name="item.icon" />
    </button>

    <button
      v-for="item in NAV_ITEMS.slice(2, 4)"
      :key="item.key"
      type="button"
      class="nav-btn plan"
      :class="{ on: activeNav === item.key }"
      :data-nav="item.key"
      :title="`${item.label}（${item.slice}）`"
      :aria-current="activeNav === item.key ? 'page' : undefined"
      @click="emit('select-nav', item.key)"
    >
      <NavIcon :name="item.icon" />
    </button>

    <div class="sep" />

    <button
      v-for="item in NAV_ITEMS.slice(4)"
      :key="item.key"
      type="button"
      class="nav-btn plan"
      :class="{ on: activeNav === item.key }"
      :data-nav="item.key"
      :title="`${item.label}（${item.slice}）`"
      :aria-current="activeNav === item.key ? 'page' : undefined"
      @click="emit('select-nav', item.key)"
    >
      <NavIcon :name="item.icon" />
    </button>

    <div class="spacer" />

    <button type="button" class="nav-btn" title="设置" @click="emit('open-settings')">
      <NavIcon name="settings" />
    </button>

    <button
      type="button"
      class="avatar-btn"
      :title="roleTitle"
      aria-haspopup="dialog"
      data-test="role-avatar"
      @click="emit('open-palette')"
    >
      <span class="avatar" :style="avatarStyle">{{ avatarLetter }}</span>
    </button>
  </nav>
</template>

<style scoped>
.rail {
  width: 56px;
  flex: 0 0 56px;
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 0;
  gap: 4px;
  background: var(--panel);
}

.nav-btn {
  position: relative;
  width: 44px;
  height: 40px;
  border-radius: 4px;
  display: grid;
  place-items: center;
  color: var(--dim);
}

.nav-btn:hover {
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
  left: -6px;
  top: 8px;
  bottom: 8px;
  width: 2px;
  border-radius: 2px;
  background: var(--accent);
}

/* 计划中：暗一档 + 右上角小点 */
.nav-btn.plan {
  color: var(--dim);
  opacity: 0.62;
}

.nav-btn.plan:hover {
  opacity: 0.9;
}

.nav-btn.plan::after {
  content: '';
  position: absolute;
  right: 7px;
  top: 7px;
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--dim);
}

.sep {
  width: 24px;
  height: 1px;
  background: var(--line);
  margin: 5px 0;
}

.spacer {
  flex: 1;
}

.avatar-btn {
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border-radius: 4px;
  margin-top: 2px;
}

.avatar-btn:hover {
  background: var(--panel-2);
}

.avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 600;
  color: #0e1013;
  background: var(--line-strong);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08) inset;
}
</style>
