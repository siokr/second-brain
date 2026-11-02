<script setup lang="ts">
import type { Branch, Entry } from '@shared/domain'
import { SECURITY_CLASS, SECURITY_LABEL, fieldCount, formatShortDate } from '../lib/format'

const props = defineProps<{
  entries: Entry[]
  activeEntryId: string | null
  path: Branch[]
  sortKey: 'title' | 'updated' | 'fields'
  sortDir: 'asc' | 'desc'
  accent: string
}>()

const emit = defineEmits<{
  (event: 'select', entry: Entry): void
  (event: 'sort', key: 'title' | 'updated' | 'fields'): void
  (event: 'new'): void
  (event: 'ai'): void
  (event: 'import'): void
  (event: 'select-branch', branchId: string): void
}>()

const SORT_LABEL: Record<'title' | 'updated' | 'fields', string> = {
  title: '标题',
  updated: '修改时间',
  fields: '字段数'
}

function isActive(key: 'title' | 'updated' | 'fields'): boolean {
  return props.sortKey === key
}
</script>

<template>
  <div class="list-area">
    <nav class="crumbs" :style="{ '--role-accent': accent }">
      <template v-for="(crumb, index) in path" :key="crumb.id">
        <a v-if="index < path.length - 1" href="#" @click.prevent="emit('select-branch', crumb.id)">
          {{ crumb.name }}
        </a>
        <span v-if="index < path.length - 1" class="sep">/</span>
      </template>
      <span class="cur">{{ path[path.length - 1]?.name ?? '未选分支' }}</span>
      <span class="spacer" />
      <span class="count">{{ entries.length }} 条 · 按{{ SORT_LABEL[sortKey] }}{{ sortDir === 'desc' ? '↓' : '↑' }}</span>
      <button type="button" class="new-btn" @click="emit('import')">批量导入</button>
      <button type="button" class="new-btn" @click="emit('ai')">AI 提取</button>
      <button type="button" class="new-btn" @click="emit('new')">+ 新条目</button>
    </nav>

    <div class="thead">
      <span :class="{ active: isActive('title') }" class="sortable" @click="emit('sort', 'title')">标题</span>
      <span :class="{ active: isActive('updated') }" class="sortable" @click="emit('sort', 'updated')">修改</span>
      <span :class="{ active: isActive('fields') }" class="sortable" @click="emit('sort', 'fields')">字段</span>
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
        <span class="m">{{ formatShortDate(entry.updatedAt) }}</span>
        <span class="f">{{ fieldCount(entry) || '—' }}</span>
        <span class="s" :class="SECURITY_CLASS[entry.security]">{{ SECURITY_LABEL[entry.security] }}</span>
      </div>
      <div v-if="!entries.length" class="empty">这个分支还没有条目</div>
    </div>
  </div>
</template>

<style scoped>
.list-area {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  max-height: 42%;
  border-bottom: 1px solid var(--line);
}

.crumbs {
  height: 32px;
  flex: 0 0 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 14px;
  border-bottom: 1px solid var(--line);
  font-size: 12px;
  color: var(--dim);
  background: var(--panel);
}

.crumbs a {
  color: var(--muted);
  text-decoration: none;
}

.crumbs a:hover {
  color: var(--text);
}

.crumbs .sep {
  color: var(--line-strong);
}

.crumbs .cur {
  color: var(--role-accent, var(--text));
  font-weight: 500;
}

.spacer {
  flex: 1;
}

.count {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--dim);
}

.new-btn {
  font-size: 10px;
  padding: 2px 8px;
  border: 1px solid var(--line-strong);
  border-radius: 3px;
  color: var(--muted);
}

.new-btn:hover {
  color: var(--accent);
  border-color: rgba(216, 166, 87, 0.45);
}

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
  font-size: 10px;
  letter-spacing: 0.06em;
  color: var(--dim);
  background: var(--panel);
}

.sortable {
  cursor: pointer;
}

.sortable::after {
  content: ' ↕';
  opacity: 0.5;
}

.sortable.active {
  color: var(--text);
}

.sortable.active::after {
  content: ' ↓';
  color: var(--accent);
}

.lbody {
  flex: 1;
  overflow: auto;
}

.lrow {
  height: 28px;
  font-size: 12px;
  color: var(--muted);
  cursor: pointer;
}

.lrow:hover {
  background: rgba(255, 255, 255, 0.03);
}

.lrow.on {
  background: color-mix(in srgb, var(--role-accent) 12%, transparent);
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
  font-size: 10px;
  color: var(--dim);
}

.s {
  font-size: 9px;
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
  color: #d97a7a;
}

.empty {
  padding: 16px 14px;
  font-size: 11px;
  color: var(--dim);
}
</style>
