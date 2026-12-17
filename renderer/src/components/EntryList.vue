<script setup lang="ts">
/** 条目列表：侧栏卡片为默认形态，wide 形态供浮层和窄窗口使用。 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { Branch, Entry } from '@shared/domain'
import { SECURITY_CLASS, SECURITY_LABEL, fieldCount, formatShortDate } from '../lib/format'
import NavIcon from './NavIcon.vue'
import SelectField from './SelectField.vue'

const props = defineProps<{
  entries: Entry[]
  hasLocked?: boolean
  visibleOnly?: boolean
  activeEntryId: string | null
  path: Branch[]
  sortKey: 'title' | 'updated' | 'fields'
  sortDir: 'asc' | 'desc'
  accent: string
  /**
   * panel = 侧栏两行卡片（默认，280px）
   * wide  = 原来的四列宽表
   */
  variant?: 'panel' | 'wide'
  /**
   * 这个角色下有几个分支（S13）。
   * 0 个时列表里不该只写「还没有条目」——用户真正卡住的是「还没建分支」，
   * 得给他两个能点的下一步：用 AI 起一棵树 / 手动建第一个。
   */
  branchCount?: number
  aiDisabled?: boolean
  importDisabled?: boolean
}>()

const emit = defineEmits<{
  (event: 'select', entry: Entry): void
  (event: 'sort', key: 'title' | 'updated' | 'fields'): void
  (event: 'new'): void
  (event: 'ai'): void
  (event: 'import'): void
  (event: 'select-branch', branchId: string): void
  (event: 'suggest-tree'): void
  (event: 'create-branch'): void
}>()

const sortOptions = [
  { value: 'updated', label: '修改时间' },
  { value: 'title', label: '标题' },
  { value: 'fields', label: '字段数' }
] as const

function pickSort(value: string): void {
  const option = sortOptions.find(option => option.value === value)
  if (option && option.value !== props.sortKey) emit('sort', option.value)
}

const actionsMenuOpen = ref(false)
const actionsMenuWrap = ref<HTMLElement | null>(null)
const actionsMenuButton = ref<HTMLButtonElement | null>(null)
const actionsMenuItems = ref<HTMLElement[]>([])

function setActionsMenuItem(element: unknown, index: number): void {
  if (element instanceof HTMLElement) actionsMenuItems.value[index] = element
}

function enabledActionsMenuItems(): HTMLElement[] {
  return actionsMenuItems.value.filter(item => item?.offsetParent && !(item as HTMLButtonElement).disabled)
}

async function toggleActionsMenu(): Promise<void> {
  if (!actionsMenuOpen.value && props.importDisabled && props.aiDisabled) {
    actionsMenuButton.value?.focus()
    return
  }
  actionsMenuOpen.value = !actionsMenuOpen.value
  if (actionsMenuOpen.value) {
    await nextTick()
    enabledActionsMenuItems()[0]?.focus()
  }
}

function closeActionsMenu(restoreFocus = false): void {
  if (!actionsMenuOpen.value) return
  if (restoreFocus) actionsMenuButton.value?.focus()
  actionsMenuOpen.value = false
}

function runOverflowAction(action: 'import' | 'ai'): void {
  if ((action === 'import' && props.importDisabled) || (action === 'ai' && props.aiDisabled)) return
  closeActionsMenu()
  if (action === 'import') emit('import')
  else emit('ai')
}

function onActionsMenuKeydown(event: KeyboardEvent): void {
  const items = enabledActionsMenuItems()
  const current = items.indexOf(document.activeElement as HTMLElement)
  if (event.key === 'Tab') {
    closeActionsMenu()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeActionsMenu(true)
    return
  }
  let next = current
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (current + 1 + items.length) % items.length
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (current - 1 + items.length) % items.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.length - 1
  else return
  event.preventDefault()
  items[next]?.focus()
}

function onDocumentPointerDown(event: MouseEvent): void {
  if (actionsMenuOpen.value && !actionsMenuWrap.value?.contains(event.target as Node)) closeActionsMenu()
}

watch(actionsMenuOpen, (open) => {
  if (open) document.addEventListener('mousedown', onDocumentPointerDown)
  else document.removeEventListener('mousedown', onDocumentPointerDown)
})
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentPointerDown)
})
</script>

<template>
  <div class="list-area" :class="variant ?? 'panel'">
    <nav v-if="path.length > 1" class="branch-path" aria-label="上级分支">
      <template v-for="(crumb, index) in path.slice(0, -1)" :key="crumb.id">
        <span v-if="index > 0" class="sep" aria-hidden="true">/</span>
        <a href="#" @click.prevent="emit('select-branch', crumb.id)">
          {{ crumb.name }}
        </a>
      </template>
    </nav>
    <div class="crumbs" :style="{ '--role-accent': accent }">
      <span class="cur" :title="path.at(-1)?.name">{{ path.at(-1)?.name ?? '未选分支' }}</span>
      <span class="count status-text">{{ visibleOnly ? '可见 ' : '' }}{{ entries.length }} 条</span>
      <SelectField
        class="sort-key"
        data-test="memory-sort-key"
        :model-value="sortKey"
        :options="[...sortOptions]"
        variant="pill"
        aria-label="排序依据"
        @update:model-value="pickSort"
      />
      <button
        type="button"
        class="btn-ghost sort-btn"
        data-test="memory-sort-direction"
        :aria-label="sortDir === 'desc' ? '当前降序，切换为升序' : '当前升序，切换为降序'"
        :aria-pressed="sortDir === 'desc'"
        @click="emit('sort', sortKey)"
      >
        <span aria-hidden="true">{{ sortDir === 'desc' ? '↓' : '↑' }}</span>
        {{ sortDir === 'desc' ? '降序' : '升序' }}
      </button>
    </div>

    <div class="action-row flat-toolbar">
      <button type="button" class="btn-secondary action-btn" data-test="act-import" :disabled="importDisabled" @click="emit('import')">
        <NavIcon name="import" :size="13" />
        <span>导入</span>
      </button>
      <button type="button" class="btn-secondary action-btn" data-test="act-ai" :disabled="aiDisabled" @click="emit('ai')">
        <NavIcon name="ai" :size="13" />
        <span>AI 提取</span>
      </button>
      <button type="button" class="btn-primary action-btn" data-test="act-new" @click="emit('new')">
        <NavIcon name="plus" :size="13" />
        <span>新建</span>
      </button>
      <div ref="actionsMenuWrap" class="menu-wrap list-actions-more">
        <button
          ref="actionsMenuButton"
          type="button"
          class="btn-ghost tool-button"
          data-test="list-actions-menu"
          title="更多列表操作"
          aria-label="更多列表操作"
          aria-haspopup="menu"
          :aria-expanded="actionsMenuOpen"
          @click="toggleActionsMenu"
        >
          <NavIcon name="more" :size="14" />
        </button>
        <div
          v-if="actionsMenuOpen"
          class="menu overflow-menu"
          data-test="list-actions-overflow"
          role="menu"
          aria-label="列表操作"
          @keydown="onActionsMenuKeydown"
        >
          <button :ref="(el) => setActionsMenuItem(el, 0)" type="button" class="menu-item" role="menuitem" tabindex="-1" :disabled="importDisabled" @click="runOverflowAction('import')">
            <NavIcon name="import" :size="13" /><span>导入</span>
          </button>
          <button :ref="(el) => setActionsMenuItem(el, 1)" type="button" class="menu-item" role="menuitem" tabindex="-1" :disabled="aiDisabled" @click="runOverflowAction('ai')">
            <NavIcon name="ai" :size="13" /><span>AI 提取</span>
          </button>
        </div>
      </div>
    </div>

    <div v-if="(variant ?? 'panel') === 'panel'" class="cards">
      <button
        v-for="entry in entries"
        :key="entry.id"
        type="button"
        class="card"
        :class="{ on: entry.id === activeEntryId }"
        :style="{ '--role-accent': accent }"
        @click="emit('select', entry)"
      >
        <span class="ct" :title="entry.title">{{ entry.title }}</span>
        <span class="cm">
          <span class="mono status-text">{{ formatShortDate(entry.updatedAt) }}</span>
          <span class="sepdot" />
          <span>{{ fieldCount(entry) || 0 }} 字段</span>
          <span class="sec status-text" :class="SECURITY_CLASS[entry.security]">{{ SECURITY_LABEL[entry.security] }}</span>
        </span>
      </button>
      <p v-if="hasLocked" class="empty locked-placeholder">解锁后可见</p>
      <p v-if="!entries.length && branchCount === 0" class="empty first-run">
        <span class="first-run-title">这个角色还没有分支</span>
        <span class="first-run-hint">分支是放记忆的抽屉，先建一个才能记东西。</span>
        <button type="button" class="btn-primary" @click="emit('suggest-tree')">
          用 AI 起一棵树
        </button>
        <button type="button" class="btn-secondary" @click="emit('create-branch')">
          手动建第一个
        </button>
      </p>
      <p v-else-if="!entries.length && !hasLocked" class="empty empty-branch">
        <span class="first-run-title">这个分支还没有条目</span>
        <button type="button" class="btn-primary" @click="emit('new')">写第一条</button>
        <button type="button" class="btn-secondary" data-test="empty-import" @click="emit('import')">
          从别处导入
        </button>
      </p>
    </div>

    <template v-else>
      <div class="thead">
        <button
          v-for="option in sortOptions"
          :key="option.value"
          type="button"
          class="btn-ghost sortable"
          :aria-pressed="sortKey === option.value"
          @click="emit('sort', option.value)"
        >{{ option.label }}</button>
        <span>密级</span>
      </div>
      <div class="lbody">
        <div
          v-for="entry in entries"
          :key="entry.id"
          class="lrow"
          :class="{ on: entry.id === activeEntryId }"
          :style="{ '--role-accent': accent }"
          @click="emit('select', entry)"
        >
          <span class="t">{{ entry.title }}</span>
          <span class="m status-text">{{ formatShortDate(entry.updatedAt) }}</span>
          <span class="f">{{ fieldCount(entry) || '—' }}</span>
          <span class="s status-text" :class="SECURITY_CLASS[entry.security]">{{ SECURITY_LABEL[entry.security] }}</span>
        </div>
        <div v-if="hasLocked" class="empty locked-placeholder">解锁后可见</div>
        <div v-if="!entries.length && !hasLocked" class="empty">这个分支还没有条目</div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.list-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  container-name: entry-list;
  container-type: inline-size;
}

.crumbs {
  height: 32px;
  flex: 0 0 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-md);
  color: var(--dim);
  background: var(--panel);
  overflow: hidden;
  white-space: nowrap;
}

.branch-path {
  display: flex;
  flex: none;
  gap: 6px;
  padding: 5px 10px 2px;
  overflow: auto hidden;
  scrollbar-width: thin;
  white-space: nowrap;
  background: var(--panel);
  font-size: var(--fs-sm);
}

.branch-path a {
  flex: none;
  color: var(--muted);
  text-decoration: none;
}

.branch-path a:hover {
  color: var(--text);
}

.branch-path .sep {
  color: var(--line-strong);
}

.crumbs .cur {
  flex: 1;
  min-width: 0;
  color: color-mix(in srgb, var(--role-accent, var(--text)) 40%, var(--text));
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 条数：面包屑行右端，比分支名暗一档 */
.crumbs .count {
  flex: 0 0 auto;
  font-size: var(--fs-sm);
  color: var(--dim);
}

.sort-key {
  flex: none;
}

.sort-key :deep(.trigger) {
  min-width: 82px;
  padding: 0 9px;
  gap: 7px;
  font-size: var(--fs-sm);
}

.sort-btn {
  flex: none;
  min-width: 52px;
  padding-inline: 8px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  background: var(--ctl-bg);
  color: var(--muted);
}

/*
 * 操作行（#6）：三个带文字的按钮平分宽度。
 * 之前是 28px 纯图标，用户原话「太小太不明显」——
 * 图标本身没问题，问题是没有任何文字，只能靠 tooltip 才知道是什么。
 */
.action-row {
  flex: 0 0 auto;
  display: flex;
  gap: 5px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}

.list-actions-more {
  display: none;
  flex: 0 0 auto;
}

.action-btn {
  flex: 1;
  min-width: 0;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 4px;
}

.action-btn span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container entry-list (max-width: 260px) {
  .action-row > [data-test='act-import'],
  .action-row > [data-test='act-ai'] {
    display: none;
  }

  .list-actions-more {
    display: block;
  }
}

.cards {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 7px 10px 7px 12px;
  border-bottom: 1px solid var(--line);
  border-left: 2px solid transparent;
  text-align: left;
}

.card:hover {
  background: rgba(255, 255, 255, 0.03);
}

.card.on {
  background: color-mix(in srgb, var(--role-accent, var(--accent)) 12%, transparent);
  border-left-color: var(--role-accent, var(--accent));
}

.ct {
  font-size: var(--fs-lg);
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card.on .ct {
  color: var(--text);
}

.cm {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
  color: var(--dim);
}

.sepdot {
  width: 2px;
  height: 2px;
  border-radius: 50%;
  background: var(--line-strong);
}

.cm .sec {
  margin-left: auto;
  font-size: var(--fs-xs);
}

/* ── 四列宽表 ── */
.thead,
.lrow {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 78px 62px 52px;
  gap: 8px;
  align-items: center;
  padding: 0 14px;
}

.thead {
  height: 26px;
  flex: 0 0 26px;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-xs);
  letter-spacing: 0.06em;
  color: var(--dim);
  background: var(--panel);
}

.sortable {
  text-align: left;
  padding-inline: 0;
}

.sortable[aria-pressed='true'] {
  color: var(--accent);
}

.lbody {
  flex: 1;
  overflow: auto;
}

.lrow {
  height: 28px;
  font-size: var(--fs-md);
  color: var(--muted);
  cursor: pointer;
}

.lrow:hover {
  background: rgba(255, 255, 255, 0.03);
}

.lrow.on {
  background: color-mix(in srgb, var(--role-accent, var(--accent)) 12%, transparent);
  color: var(--text);
}

.t {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.m,
.f {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--dim);
}

.s {
  font-size: var(--fs-xs);
}

.s-public {
  color: var(--dim);
}

.s-shared {
  color: var(--muted);
}

.s-enc {
  color: var(--warn);
}

.s-strict {
  color: var(--danger);
}

.empty {
  padding: 16px 14px;
  font-size: var(--fs-sm);
  color: var(--dim);
}

/*
 * 首次使用的空状态（S13）：不是一句话，是两个能点的下一步。
 *
 * de-slop：原来外面套了一圈虚线圆角框，而里面的按钮是 8px 圆角 ——
 * 外框 6px 装 8px 的按钮，嵌套圆角是反的（内 > 外）。
 * 而且标题已经说了"这个分支还没有条目"，框不提供任何额外信息，所以去掉。
 */
.empty.first-run,
.empty.empty-branch {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin: 10px;
  padding: 14px;
}

.first-run-title {
  font-size: var(--fs-md);
  color: var(--muted);
}

.first-run-hint {
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--dim);
}
</style>
