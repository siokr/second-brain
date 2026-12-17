<script setup lang="ts">
/**
 * 角色命令面板（U15）。
 *
 * 替代 S4.5 的竖排小圆点：小圆点只有 10px，角色一多就认不出、难点中；
 * 全屏大模态又会挡住侧栏，切完才看到结果。
 * 这里用 420px 窄浮层：不遮挡侧栏，而且**切之前就知道那边有什么**
 * （每行带 `N 分支 · M 条`，数据来自 U20 的 roles:stats，一次往返拿全）。
 */
import { computed, nextTick, ref, watch } from 'vue'
import type { Role } from '@shared/domain'
import type { RoleStats } from '@shared/ipc'
import { roleColor, roleInitial } from '../lib/colors'

const props = defineProps<{
  open: boolean
  roles: Role[]
  activeRoleId: string
  stats: RoleStats[]
  /** 最近一次操作的错误（如新建角色失败），面板里就地显示 */
  error?: string | null
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'select', roleId: string): void
  (event: 'create', name: string): void
}>()

const query = ref('')
const cursor = ref(0)
const inputEl = ref<HTMLInputElement | null>(null)
const listEl = ref<HTMLElement | null>(null)

const statsOf = computed(() => {
  const map = new Map<string, RoleStats>()
  for (const item of props.stats) map.set(item.roleId, item)
  return map
})

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.roles
  return props.roles.filter((role) => role.name.toLowerCase().includes(q))
})

/** 只有空输入时数字键才直切；输着字按 1 应该打进搜索框 */
const directKeys = computed(() => query.value.trim() === '')

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    query.value = ''
    const index = props.roles.findIndex((role) => role.id === props.activeRoleId)
    cursor.value = index >= 0 ? index : 0
    await nextTick()
    inputEl.value?.focus()
    scrollCursorIntoView()
  }
)

watch(filtered, () => {
  if (cursor.value > filtered.value.length - 1) cursor.value = Math.max(0, filtered.value.length - 1)
})

function scrollCursorIntoView(): void {
  const list = listEl.value
  if (!list) return
  const row = list.querySelector<HTMLElement>(`[data-index="${cursor.value}"]`)
  row?.scrollIntoView({ block: 'nearest' })
}

function statLine(roleId: string): string {
  const stat = statsOf.value.get(roleId)
  if (!stat) return '— 分支 · — 条'
  return `${stat.branchCount} 分支 · ${stat.visibleOnly ? '可见 ' : ''}${stat.entryCount} 条`
}

function pick(roleId: string): void {
  emit('select', roleId)
  emit('close')
}

function move(delta: number): void {
  if (!filtered.value.length) return
  const size = filtered.value.length
  cursor.value = (cursor.value + delta + size) % size
  scrollCursorIntoView()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    move(1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    move(-1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    const role = filtered.value[cursor.value]
    if (role) {
      pick(role.id)
      return
    }
    // 一个角色都没有时，回车 = 用当前输入新建
    const name = query.value.trim()
    if (name) emit('create', name)
    return
  }
  if (directKeys.value && /^[1-9]$/.test(event.key)) {
    const role = filtered.value[Number(event.key) - 1]
    if (role) {
      event.preventDefault()
      pick(role.id)
    }
  }
}

function onMaskClick(event: MouseEvent): void {
  if (event.target === event.currentTarget) emit('close')
}

function onInput(event: Event): void {
  query.value = (event.target as HTMLInputElement).value
  cursor.value = 0
}
</script>

<template>
  <div v-if="open" class="mask" @click="onMaskClick">
    <div
      class="palette"
      role="dialog"
      aria-modal="true"
      aria-label="切换角色"
      @keydown="onKeydown"
    >
      <input
        ref="inputEl"
        class="search"
        :value="query"
        placeholder="输入角色名筛选，或按 1/2/3 直切"
        autocomplete="off"
        spellcheck="false"
        @input="onInput"
      />

      <div ref="listEl" class="list" role="listbox" aria-label="角色">
        <button
          v-for="(role, index) in filtered"
          :key="role.id"
          type="button"
          class="item"
          :class="{ sel: index === cursor, current: role.id === activeRoleId }"
          :data-index="index"
          role="option"
          :aria-selected="index === cursor"
          @click="pick(role.id)"
          @mouseenter="cursor = index"
        >
          <span class="dot" :style="{ background: roleColor(role) }">{{ roleInitial(role) }}</span>
          <span class="nm">{{ role.name }}</span>
          <span v-if="role.id === activeRoleId" class="tag">当前</span>
          <span class="stat">{{ statLine(role.id) }}</span>
          <span v-if="index < 9" class="kbd">{{ index + 1 }}</span>
        </button>

        <p v-if="!filtered.length" class="empty">
          没有匹配的角色{{ query.trim() ? `「${query.trim()}」` : '' }}。
          <template v-if="query.trim()"><br />按 Enter 新建这个角色。</template>
        </p>
      </div>

      <p v-if="error" class="err">{{ error }}</p>

      <div class="foot">
        <span>Enter 切换</span>
        <span>Esc 关闭</span>
        <span>↑↓ 移动</span>
        <span v-if="directKeys">1/2/3 直切</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mask {
  position: fixed;
  inset: 0;
  z-index: 200;
  background: rgba(8, 9, 11, 0.55);
  /* 居中偏上：不盖住侧栏，也不像全屏大模态 */
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 120px;
}

.palette {
  width: 420px;
  max-height: 420px;
  display: flex;
  flex-direction: column;
  background: var(--panel-2);
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.7);
  overflow: hidden;
}

.search {
  width: 100%;
  background: none;
  border: 0;
  border-bottom: 1px solid var(--line);
  padding: 11px 14px;
  font-size: var(--fs-lg);
  font-family: inherit;
  color: var(--text);
  outline: none;
  user-select: text;
}

.search::placeholder {
  color: var(--dim);
}

.list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 4px;
}

.item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 10px;
  border-radius: 4px;
  font-size: var(--fs-md);
  color: var(--muted);
  text-align: left;
}

.item:hover,
.item.sel {
  background: rgba(255, 255, 255, 0.07);
  color: var(--text);
}

.dot {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  flex: 0 0 16px;
  display: grid;
  place-items: center;
  font-size: var(--fs-xs);
  font-weight: 600;
  color: #0e1013;
}

.nm {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tag {
  flex: 0 0 auto;
  font-size: var(--fs-xs);
  color: var(--accent);
  border: 1px solid var(--accent-line);
  border-radius: 2px;
  padding: 0 4px;
}

.stat {
  flex: 0 0 auto;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--dim);
}

.item.sel .stat {
  color: var(--muted);
}

.kbd {
  flex: 0 0 auto;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--dim);
  border: 1px solid var(--line-strong);
  border-radius: 2px;
  padding: 0 4px;
}

.empty {
  padding: 16px 12px;
  font-size: var(--fs-sm);
  line-height: 1.8;
  color: var(--dim);
  text-align: center;
}

.err {
  padding: 6px 14px;
  font-size: var(--fs-sm);
  color: var(--danger);
  border-top: 1px solid var(--line);
}

.foot {
  display: flex;
  gap: 12px;
  padding: 5px 12px;
  border-top: 1px solid var(--line);
  font-size: var(--fs-xs);
  color: var(--dim);
}
</style>
