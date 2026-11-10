<script setup lang="ts">
import { computed, ref } from 'vue'
import NavIcon from './NavIcon.vue'
import type { EditorTab } from '../composables/useEditorTabs'

const props = defineProps<{
  tabs: EditorTab[]
  activeId: string | null
  /** 每条标签是否脏（判断逻辑在 useEditorTabs，这里只负责显示） */
  dirtyIds: string[]
  /**
   * 激活标签的**实时**标题。
   * 标签里存的 title 只在切走时才更新（flush），不传这个的话
   * 用户正在改标题时标签上还是旧名字，看起来像"没改到"。
   */
  liveTitle: string
}>()

const emit = defineEmits<{
  (event: 'activate', tabId: string): void
  (event: 'close', tabId: string): void
  /** 脏标签：保存后关闭 */
  (event: 'save-close', tabId: string): void
  /** 脏标签：放弃改动直接关 */
  (event: 'discard-close', tabId: string): void
}>()

/** 正在问"要不要保留改动"的那条标签 */
const askingId = ref<string | null>(null)

const askingTab = computed(() => props.tabs.find((tab) => tab.id === askingId.value) ?? null)

function labelOf(tab: EditorTab): string {
  /* 激活那条用实时标题，其它用标签里存的那份 */
  const raw = tab.id === props.activeId ? props.liveTitle : tab.content.title
  return raw.trim() || '未命名'
}

function isDirty(tabId: string): boolean {
  return props.dirtyIds.includes(tabId)
}

/**
 * 点 ×：干净的直接关；脏的先问。
 *
 * 为什么不在关的时候直接 `window.confirm`：那是二选一（丢 / 不丢），
 * 而这里的正确答案有三个（存了再关 / 丢掉 / 反悔）。二选一会逼用户在
 * "为了保住改动而放弃关标签"和"为了关标签而丢改动"之间做选择。
 */
function requestClose(tabId: string): void {
  if (isDirty(tabId)) {
    askingId.value = tabId
    return
  }
  emit('close', tabId)
}

function discard(): void {
  const id = askingId.value
  askingId.value = null
  if (id) emit('discard-close', id)
}

function saveThenClose(): void {
  const id = askingId.value
  askingId.value = null
  if (id) emit('save-close', id)
}

function cancel(): void {
  askingId.value = null
}
</script>

<template>
  <div class="tabbar" data-test="tabbar">
    <div class="tabs" role="tablist">
      <div
        v-for="tab in tabs"
        :key="tab.id"
        class="tab"
        :class="{ on: tab.id === activeId }"
        role="tab"
        :aria-selected="tab.id === activeId"
        :data-test="`tab-${tab.entryId ?? 'new'}`"
        :title="labelOf(tab)"
        @click="emit('activate', tab.id)"
      >
        <span v-if="isDirty(tab.id)" class="dot" aria-label="有未保存改动" />
        <span class="tab-label">{{ labelOf(tab) }}</span>
        <button
          type="button"
          class="tab-x"
          :title="`关闭 ${labelOf(tab)}`"
          :aria-label="`关闭 ${labelOf(tab)}`"
          @click.stop="requestClose(tab.id)"
        >
          <NavIcon name="close" :size="10" />
        </button>
      </div>
    </div>

    <!--
      脏标签的关闭确认：就地出现在标签栏下面，不弹模态。
      三个选项对应三种真实意图，用户不用二选一。
    -->
    <div v-if="askingTab" class="ask" data-test="tab-close-ask">
      <span class="ask-text">
        「{{ labelOf(askingTab) }}」有未保存的改动
      </span>
      <button type="button" class="ctl-btn askbtn primary" data-test="tab-save-close" @click="saveThenClose">
        保存后关闭
      </button>
      <button type="button" class="ctl-btn askbtn danger" data-test="tab-discard-close" @click="discard">
        放弃改动
      </button>
      <button type="button" class="ctl-btn askbtn" data-test="tab-cancel-close" @click="cancel">取消</button>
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
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.tabs::-webkit-scrollbar {
  display: none;
}

.tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  max-width: 180px;
  height: 26px;
  padding: 0 4px 0 9px;
  border: 1px solid var(--line);
  border-radius: var(--ctl-radius) var(--ctl-radius) 0 0;
  background: var(--ctl-bg);
  color: var(--muted);
  font-size: var(--fs-sm);
  cursor: pointer;
  transition: background 120ms, color 120ms, border-color 120ms;
}

.tab:hover {
  background: var(--ctl-bg-hover);
  color: var(--text);
}

.tab.on {
  color: var(--text);
  background: var(--panel-2);
  border-color: var(--line-strong);
  /* 顶上一条强调色，和"当前活跃"对上 */
  box-shadow: inset 0 2px 0 var(--accent);
}

.tab-label {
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
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 3px;
  color: var(--dim);
  flex: 0 0 auto;
}

.tab-x:hover {
  background: var(--ctl-bg-hover);
  color: var(--text);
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

.askbtn.primary {
  color: var(--accent);
  border-color: var(--accent-line);
  background: var(--accent-faint);
}

.askbtn.danger {
  color: var(--danger);
  border-color: color-mix(in srgb, var(--danger) 45%, transparent);
  background: color-mix(in srgb, var(--danger) 10%, transparent);
}

.askbtn.danger:hover {
  background: color-mix(in srgb, var(--danger) 18%, transparent);
}
</style>
