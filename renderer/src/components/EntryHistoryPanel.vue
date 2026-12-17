<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Entry, EntryHistory, FieldValue, Template } from '@shared/domain'

const props = defineProps<{
  active: boolean
  entryId: string | null
  dirty: boolean
  templates: Template[]
}>()
const emit = defineEmits<{ (event: 'restored', entry: Entry): void }>()

const items = ref<EntryHistory[]>([])
const selectedId = ref<string | null>(null)
const loading = ref(false)
const restoring = ref(false)
const confirmOpen = ref(false)
const message = ref<string | null>(null)
const error = ref<string | null>(null)

const selected = computed(() => items.value.find(item => item.id === selectedId.value) ?? null)
const templateName = computed(() => {
  const id = selected.value?.templateId
  return id ? (props.templates.find(template => template.id === id)?.name ?? '已删除的模板') : '无模板'
})

function dateTime(value: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).format(value)
}

function summary(item: EntryHistory): string {
  if (item.locked) return '已加密版本'
  const plain = item.bodyMd.replace(/[#>*_`\n]+/g, ' ').trim()
  return plain || item.title || '空白内容'
}

function fieldText(value: FieldValue): string {
  if (value === null || value === '') return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  return String(value)
}

function moveSelection(event: KeyboardEvent, index: number): void {
  let next = index
  if (event.key === 'ArrowDown') next = Math.min(index + 1, items.value.length - 1)
  else if (event.key === 'ArrowUp') next = Math.max(index - 1, 0)
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.value.length - 1
  else return
  event.preventDefault()
  selectedId.value = items.value[next]?.id ?? null
  confirmOpen.value = false
  message.value = null
  const options = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>('[role="option"]')
  options?.[next]?.focus()
}

async function load(): Promise<void> {
  confirmOpen.value = false
  message.value = null
  error.value = null
  if (!props.entryId) {
    items.value = []
    selectedId.value = null
    return
  }
  loading.value = true
  try {
    items.value = await window.bridge.listEntryHistory(props.entryId)
    if (!items.value.some(item => item.id === selectedId.value)) selectedId.value = items.value[0]?.id ?? null
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : String(caught)
  } finally {
    loading.value = false
  }
}

async function restore(): Promise<void> {
  const version = selected.value
  if (!props.entryId || !version || version.locked || props.dirty || restoring.value) return
  restoring.value = true
  error.value = null
  try {
    const entry = await window.bridge.restoreEntryHistory(props.entryId, version.id)
    emit('restored', entry)
    confirmOpen.value = false
    await load()
    message.value = '已恢复；恢复前的内容也已保留在历史中，可随时撤回。'
  } catch (caught) {
    error.value = caught instanceof Error ? caught.message : String(caught)
  } finally {
    restoring.value = false
  }
}

watch(() => [props.active, props.entryId] as const, ([active]) => {
  if (active) void load()
}, { immediate: true })
</script>

<template>
  <section class="history" aria-label="条目版本历史" data-test="entry-history">
    <p v-if="!entryId" class="empty">保存条目后才能查看历史。</p>
    <template v-else>
      <header>
        <div><strong>版本历史</strong><small>记录保存前的内容；恢复前也会保留当前版本</small></div>
        <button type="button" class="btn-ghost" :disabled="loading" aria-label="刷新版本历史" @click="load">刷新</button>
      </header>
      <p v-if="dirty" class="notice" data-test="history-dirty-warning">当前标签有未保存改动。请先保存，再恢复历史版本。</p>
      <p v-if="message" class="success" role="status">{{ message }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="loading" class="empty">正在读取历史…</p>
      <p v-else-if="items.length === 0" class="empty">还没有历史版本。内容变化后手动保存，旧版本会出现在这里。</p>
      <div v-else class="layout">
        <div class="version-list" role="listbox" aria-label="历史版本">
          <button
            v-for="(item, index) in items" :key="item.id" type="button" role="option"
            :aria-selected="selectedId === item.id" :data-test="`history-version-${item.id}`"
            :tabindex="selectedId === item.id ? 0 : -1"
            @click="selectedId = item.id; confirmOpen = false; message = null"
            @keydown="moveSelection($event, index)"
          >
            <time :datetime="new Date(item.createdAt).toISOString()">{{ dateTime(item.createdAt) }}</time>
            <span>{{ summary(item) }}</span>
          </button>
        </div>
        <article v-if="selected" class="preview" data-test="history-preview">
          <template v-if="selected.locked">
            <div class="locked" role="status"><strong>▣ 已加密</strong><p>解锁保险库后才能预览或恢复这个版本。</p></div>
          </template>
          <template v-else>
            <div class="meta"><span>{{ templateName }}</span><time>{{ dateTime(selected.createdAt) }}</time></div>
            <h3>{{ selected.title || '无标题' }}</h3>
            <pre>{{ selected.bodyMd || '（正文为空）' }}</pre>
            <dl v-if="Object.keys(selected.fields).length">
              <template v-for="(value, key) in selected.fields" :key="key">
                <dt>{{ key }}</dt><dd>{{ fieldText(value) }}</dd>
              </template>
            </dl>
            <p v-if="confirmOpen" class="confirm" data-test="history-restore-confirm">
              <span>恢复此版本？当前已保存内容会先进入历史，可再次恢复。</span>
              <button type="button" class="btn-ghost" :disabled="restoring" @click="confirmOpen = false">取消</button>
              <button type="button" class="btn-primary" :disabled="restoring" @click="restore">{{ restoring ? '恢复中…' : '确认恢复' }}</button>
            </p>
            <button v-else type="button" class="btn-primary restore" data-test="history-restore" :disabled="dirty" @click="confirmOpen = true">恢复这个版本</button>
          </template>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
.history { padding: 12px; color: var(--text); }
header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
header div { display: grid; gap: 2px; }
header small, .empty { color: var(--dim); font-size: var(--fs-xs); }
.notice, .success, .error { margin: 8px 0; padding: 8px; border: 1px solid var(--line); font-size: var(--fs-xs); line-height: 1.5; }
.notice { color: var(--warning-text, var(--text)); background: var(--panel-2); }
.success { border-color: var(--accent); }
.error { color: var(--danger); }
.layout { display: grid; gap: 10px; }
.version-list { display: grid; gap: 4px; }
.version-list button { min-width: 0; padding: 8px; display: grid; grid-template-columns: 108px minmax(0, 1fr); gap: 8px; text-align: left; border: 1px solid var(--line); background: var(--panel-2); }
.version-list button[aria-selected="true"] { border-color: var(--accent); background: var(--active); }
.version-list time { color: var(--dim); font-size: var(--fs-xs); }
.version-list span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preview { min-width: 0; padding: 10px; border: 1px solid var(--line); background: var(--panel); }
.meta { display: flex; justify-content: space-between; gap: 8px; color: var(--dim); font-size: var(--fs-xs); }
h3 { margin: 10px 0 6px; font-size: var(--fs-md); }
pre { max-height: 220px; margin: 0; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; line-height: 1.55; }
dl { display: grid; grid-template-columns: minmax(70px, .7fr) 1fr; margin: 10px 0 0; padding-top: 8px; border-top: 1px solid var(--line); font-size: var(--fs-xs); }
dt, dd { margin: 0; padding: 3px 0; overflow-wrap: anywhere; }
dt { color: var(--dim); }
.locked { padding: 24px 8px; text-align: center; color: var(--dim); }
.confirm { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: 6px; margin: 12px 0 0; padding-top: 10px; border-top: 1px solid var(--line); font-size: var(--fs-xs); }
.confirm span { grid-column: 1 / -1; }
.restore { margin-top: 12px; }
@media (max-height: 650px) { pre { max-height: 110px; } }
</style>
