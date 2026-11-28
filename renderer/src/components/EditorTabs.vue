<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import NavIcon from './NavIcon.vue'
import type { EditorTab } from '../composables/useEditorTabs'

const props = defineProps<{
  tabs: EditorTab[]
  activeId: string | null
  /** 每条标签是否脏（判断逻辑在 useEditorTabs，这里只负责显示） */
  dirtyIds: string[]
  closingTabId: string | null
  /**
   * 激活标签的**实时**标题。
   * 标签里存的 title 只在切走时才更新（flush），不传这个的话
   * 用户正在改标题时标签上还是旧名字，看起来像"没改到"。
   */
  liveTitle: string
}>()

const emit = defineEmits<{
  (event: 'activate', tabId: string): void
  (event: 'request-close', tabId: string): void
  (event: 'cancel-close'): void
  /** 脏标签：保存后关闭 */
  (event: 'save-close', tabId: string): void
  /** 脏标签：放弃改动直接关 */
  (event: 'discard-close', tabId: string): void
}>()

const askingTab = computed(() => props.tabs.find((tab) => tab.id === props.closingTabId) ?? null)
const tabsEl = ref<HTMLElement | null>(null)
const allTabsTriggerEl = ref<HTMLButtonElement | null>(null)
const allTabsMenuEl = ref<HTMLElement | null>(null)
const allTabsOpen = ref(false)
const menuFocusIndex = ref(0)
const pendingCloseCount = ref<number | null>(null)
const saveCloseEl = ref<HTMLButtonElement | null>(null)
const closeReturnEl = ref<HTMLElement | null>(null)
const TABBABLE_SELECTOR = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

function labelOf(tab: EditorTab): string {
  /* 激活那条用实时标题，其它用标签里存的那份 */
  const raw = tab.id === props.activeId ? props.liveTitle : tab.content.title
  return raw.trim() || '未命名'
}

function isDirty(tabId: string): boolean {
  return props.dirtyIds.includes(tabId)
}

function tabDomId(tabId: string): string {
  return `editor-tab-${tabId}`
}

watch(() => props.activeId, async (activeId) => {
  if (!activeId) return
  await nextTick()
  tabsEl.value?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`)
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
})

watch(() => props.tabs.length, async (length) => {
  if (pendingCloseCount.value === null || length >= pendingCloseCount.value) return
  pendingCloseCount.value = null
  await nextTick()
  const active = tabsEl.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
  if (active) active.focus()
  else allTabsTriggerEl.value?.focus()
})

watch(() => props.closingTabId, async (tabId) => {
  if (!tabId) return
  await nextTick()
  saveCloseEl.value?.focus()
})

async function openAllTabs(): Promise<void> {
  allTabsOpen.value = true
  menuFocusIndex.value = 0
  await nextTick()
  allTabsMenuEl.value?.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus()
}

function closeAllTabs(restoreFocus = false): void {
  allTabsOpen.value = false
  if (restoreFocus) void nextTick(() => allTabsTriggerEl.value?.focus())
}

function closeAllTabsToAdjacent(backward: boolean): void {
  const tabbable = [...document.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)]
    .filter((element) => element.offsetParent !== null && !allTabsMenuEl.value?.contains(element))
  const triggerIndex = tabbable.indexOf(allTabsTriggerEl.value as HTMLElement)
  const target = tabbable[triggerIndex + (backward ? -1 : 1)]
  allTabsOpen.value = false
  void nextTick(() => (target?.isConnected ? target : allTabsTriggerEl.value)?.focus())
}

function toggleAllTabs(): void {
  if (allTabsOpen.value) closeAllTabs(true)
  else void openAllTabs()
}

function activateFromMenu(tabId: string): void {
  emit('activate', tabId)
  closeAllTabs(true)
}

function requestClose(tabId: string, event?: Event): void {
  pendingCloseCount.value = props.tabs.length
  closeReturnEl.value = event?.currentTarget as HTMLElement | null
  emit('request-close', tabId)
}

function cancelClose(): void {
  pendingCloseCount.value = null
  emit('cancel-close')
  void nextTick(() => {
    const target = closeReturnEl.value?.isConnected
      ? closeReturnEl.value
      : tabsEl.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    target?.focus()
  })
}

function onTabKeydown(event: KeyboardEvent, tabId: string): void {
  const tabs = [...(tabsEl.value?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])]
  const current = Math.max(0, tabs.findIndex((tab) => tab.dataset.tabId === tabId))
  let next = current
  if (event.key === 'ArrowRight') next = (current + 1) % tabs.length
  else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = tabs.length - 1
  else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    emit('activate', tabId)
    return
  } else return
  event.preventDefault()
  const target = props.tabs[next]
  if (!target) return
  emit('activate', target.id)
  tabs[next]?.focus()
}

function onMenuKeydown(event: KeyboardEvent): void {
  const items = [...(allTabsMenuEl.value?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
  if (!items.length) return
  const current = Math.max(0, items.indexOf(document.activeElement as HTMLElement))
  let next = current
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (current + 1) % items.length
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (current - 1 + items.length) % items.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.length - 1
  else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    items[current]?.click()
    return
  }
  else if (event.key === 'Escape') {
    event.preventDefault()
    closeAllTabs(true)
    return
  } else if (event.key === 'Tab') {
    event.preventDefault()
    closeAllTabsToAdjacent(event.shiftKey)
    return
  } else return
  event.preventDefault()
  menuFocusIndex.value = next
  items[next]?.focus()
}

function onDocumentPointerdown(event: PointerEvent): void {
  const target = event.target as Node
  if (!allTabsOpen.value || allTabsMenuEl.value?.contains(target) || allTabsTriggerEl.value?.contains(target)) return
  closeAllTabs()
}

onMounted(() => document.addEventListener('pointerdown', onDocumentPointerdown))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointerdown))
</script>

<template>
  <div class="tabbar" data-test="tabbar">
    <div class="tabs-row">
      <div ref="tabsEl" class="tabs" role="tablist" aria-label="已打开的标签">
        <div
          v-for="tab in tabs"
          :key="tab.id"
          class="tab"
          :class="{ on: tab.id === activeId }"
          :data-test="`tab-${tab.entryId ?? 'new'}`"
          @click="emit('activate', tab.id)"
        >
          <button
            :id="tabDomId(tab.id)"
            type="button"
            class="tab-main"
            role="tab"
            :aria-controls="'editor-tabpanel'"
            :aria-selected="tab.id === activeId"
            :tabindex="tab.id === activeId ? 0 : -1"
            :data-tab-id="tab.id"
            :title="labelOf(tab)"
            @click.stop="emit('activate', tab.id)"
            @keydown="onTabKeydown($event, tab.id)"
          >
            <span v-if="isDirty(tab.id)" class="dot status-text" aria-label="有未保存改动" />
            <span class="tab-label">{{ labelOf(tab) }}</span>
          </button>
          <button
            type="button"
            class="btn-ghost tool-button tab-x"
            :title="`关闭 ${labelOf(tab)}`"
            :aria-label="`关闭 ${labelOf(tab)}`"
            @click.stop="requestClose(tab.id, $event)"
            @keydown.enter.stop.prevent="requestClose(tab.id, $event)"
            @keydown.space.stop.prevent="requestClose(tab.id, $event)"
          >
            <NavIcon name="close" :size="10" />
          </button>
        </div>
      </div>
      <div class="all-tabs">
        <button
          ref="allTabsTriggerEl"
          type="button"
          class="btn-ghost tool-button all-tabs-trigger"
          data-test="all-tabs-trigger"
          title="全部标签"
          aria-label="全部标签"
          aria-haspopup="menu"
          aria-controls="all-tabs-menu"
          :aria-expanded="allTabsOpen"
          @click="toggleAllTabs"
        >
          <NavIcon name="more" :size="14" />
        </button>
        <div
          v-if="allTabsOpen"
          id="all-tabs-menu"
          ref="allTabsMenuEl"
          class="all-tabs-menu"
          data-test="all-tabs-menu"
          role="menu"
          aria-label="全部标签"
          @keydown="onMenuKeydown"
        >
          <button
            v-for="(tab, index) in tabs"
            :key="tab.id"
            type="button"
            class="all-tabs-item"
            role="menuitemradio"
            :tabindex="index === menuFocusIndex ? 0 : -1"
            :aria-checked="tab.id === activeId"
            :aria-label="`${labelOf(tab)}${isDirty(tab.id) ? '，有未保存改动' : ''}${tab.id === activeId ? '，当前标签' : ''}`"
            @click="activateFromMenu(tab.id)"
          >
            <span v-if="isDirty(tab.id)" class="dot" aria-hidden="true" />
            <span class="all-tabs-label">{{ labelOf(tab) }}</span>
            <span v-if="isDirty(tab.id)" class="sr-only">未保存</span>
            <span v-if="tab.id === activeId" class="active-mark" aria-hidden="true">✓</span>
          </button>
        </div>
      </div>
    </div>

    <!--
      脏标签的关闭确认：就地出现在标签栏下面，不弹模态。
      三个选项对应三种真实意图，用户不用二选一。
    -->
    <div
      v-if="askingTab"
      class="ask"
      data-test="tab-close-ask"
      role="alertdialog"
      aria-modal="false"
      aria-labelledby="tab-close-title"
      aria-describedby="tab-close-description"
    >
      <span id="tab-close-title" class="sr-only">未保存改动</span>
      <span id="tab-close-description" class="ask-text">
        「{{ labelOf(askingTab) }}」有未保存的改动
      </span>
      <button ref="saveCloseEl" type="button" class="btn-primary askbtn" data-test="tab-save-close" @click="emit('save-close', askingTab.id)">
        保存后关闭
      </button>
      <button type="button" class="btn-danger askbtn" data-test="tab-discard-close" @click="emit('discard-close', askingTab.id)">
        放弃改动
      </button>
      <button type="button" class="btn-secondary askbtn" data-test="tab-cancel-close" @click="cancelClose">取消</button>
    </div>
  </div>
</template>

<style scoped>
.tabbar {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
  min-width: 0;
  flex: 1 1 auto;
}

.tabs-row {
  display: flex;
  align-items: stretch;
  min-width: 0;
}

.tabs::-webkit-scrollbar {
  display: none;
}

.tab {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  max-width: 180px;
  height: 26px;
}

.tab-main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 26px;
  padding: 0 5px 0 9px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: var(--fs-sm);
  cursor: pointer;
  transition: background 120ms, color 120ms, box-shadow 120ms;
}

.tab:hover .tab-main,
.tab-main:focus-visible {
  background: var(--ctl-bg-hover);
  color: var(--text);
}

.tab.on .tab-main {
  color: var(--text);
  background: transparent;
  box-shadow: inset 0 -2px 0 var(--accent);
}

.tab-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 未保存：一个小圆点。比给整条标签染色安静，也不容易误读成"选中的是这个" */
.dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent);
  flex: 0 0 auto;
}

.tab-x {
  --tool-size: 16px;
  opacity: 0;
  transition: opacity 120ms;
}

.tab.on .tab-x,
.tab:hover .tab-x,
.tab-x:focus,
.tab-x:focus-visible {
  opacity: 1;
}

.all-tabs {
  position: relative;
  flex: 0 0 auto;
  border-left: 1px solid var(--line);
  padding-left: 4px;
  margin-left: 4px;
}

.all-tabs-trigger {
  --tool-size: 26px;
}

.all-tabs-menu {
  position: absolute;
  z-index: 30;
  top: calc(100% + 4px);
  right: 0;
  width: min(280px, calc(100vw - 32px));
  max-height: 320px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: var(--ctl-radius);
  background: var(--panel);
  box-shadow: var(--shadow-float);
}

.all-tabs-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--ctl-radius);
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}

.all-tabs-item:hover,
.all-tabs-item:focus-visible {
  outline: none;
  background: var(--ctl-bg-hover);
}

.all-tabs-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.active-mark {
  flex: 0 0 auto;
  color: var(--accent);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.ask {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--warn-line);
  border-radius: var(--ctl-radius);
  background: var(--warn-bg);
}

.ask-text {
  font-size: var(--fs-sm);
  color: var(--warn-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/*
 * 确认条里的小按钮。
 * 不复用 `.mini` —— 那是 SettingsPanel 的**局部**样式，在别的组件里不生效，
 * 写了也只会得到一个"尺寸没变"的按钮（这套重复我踩过一次）。
 */
.askbtn {
  height: 24px;
  padding: 0 10px;
  font-size: var(--fs-xs);
  flex: 0 0 auto;
}

</style>
