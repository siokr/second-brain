<script setup lang="ts">
import { computed, ref } from 'vue'
import { SECURITY_LEVELS, type FieldValue, type Role, type SecurityLevel, type Template } from '@shared/domain'
import { SECURITY_LABEL } from '../lib/format'
import { roleColor } from '../lib/colors'
import { renderMarkdown } from '../lib/markdown'
import FieldTable from './FieldTable.vue'

const props = defineProps<{
  title: string
  bodyMd: string
  security: SecurityLevel
  roleIds: string[]
  templateId: string
  fields: Record<string, FieldValue>
  templates: Template[]
  roles: Role[]
  activeTemplate: Template | null
  canSave: boolean
  busy: boolean
  editing: boolean
  branchName: string
  savedTitle: string | null
}>()

const emit = defineEmits<{
  (event: 'title-change', value: string): void
  (event: 'body-change', value: string): void
  (event: 'security-change', value: SecurityLevel): void
  (event: 'template-change', value: string): void
  (event: 'role-toggle', payload: { roleId: string; on: boolean }): void
  (event: 'field-update', payload: { key: string; value: FieldValue }): void
  (event: 'save'): void
  (event: 'cancel'): void
  (event: 'delete'): void
  (event: 'open-templates'): void
}>()

const preview = ref(false)
const rendered = computed(() => renderMarkdown(props.bodyMd))

function onTitle(event: Event): void {
  emit('title-change', (event.target as HTMLInputElement).value)
}

function onBody(event: Event): void {
  emit('body-change', (event.target as HTMLTextAreaElement).value)
}

function onSecurity(event: Event): void {
  emit('security-change', (event.target as HTMLSelectElement).value as SecurityLevel)
}

function onTemplate(event: Event): void {
  emit('template-change', (event.target as HTMLSelectElement).value)
}

function toggleRole(roleId: string): void {
  emit('role-toggle', { roleId, on: !props.roleIds.includes(roleId) })
}
</script>

<template>
  <section class="editor">
    <div class="ed-head">
      <input class="title-input" :value="title" placeholder="标题" maxlength="200" @input="onTitle" />
      <button type="button" class="segbtn" :class="{ on: !preview }" @click="preview = false">编辑</button>
      <button type="button" class="segbtn" :class="{ on: preview }" @click="preview = true">预览</button>
    </div>

    <div class="ed-meta">
      <button
        v-for="role in roles"
        :key="role.id"
        type="button"
        class="pill role-pill"
        :class="{ on: roleIds.includes(role.id) }"
        :title="`同时属于：${role.name}`"
        @click="toggleRole(role.id)"
      >
        <i class="d" :style="{ background: roleColor(role) }" />{{ role.name }}
      </button>
      <span class="pill">{{ branchName || '未选分支' }}</span>

      <label class="pill select-pill">
        模板
        <select :value="templateId" @change="onTemplate">
          <option value="">无</option>
          <option v-for="template in templates" :key="template.id" :value="template.id">{{ template.name }}</option>
        </select>
      </label>

      <label class="pill select-pill">
        密级
        <select :value="security" @change="onSecurity">
          <option v-for="level in SECURITY_LEVELS" :key="level" :value="level">{{ SECURITY_LABEL[level] }}</option>
        </select>
      </label>

      <button type="button" class="pill ghost" @click="emit('open-templates')">模板管理</button>
    </div>

    <textarea
      v-if="!preview"
      class="body-input"
      :value="bodyMd"
      placeholder="正文（Markdown）：写了什么、当时什么感觉、为什么重要"
      @input="onBody"
    />
    <div v-else class="preview" v-html="rendered" />

    <FieldTable
      v-if="activeTemplate"
      :fields="activeTemplate.fields"
      :model="fields"
      @update="(key, value) => emit('field-update', { key, value })"
    />

    <div class="actions">
      <button type="button" class="btn primary" :disabled="!canSave || busy" @click="emit('save')">
        {{ busy ? '保存中…' : editing ? '保存修改' : '保存条目' }}
      </button>
      <button v-if="editing" type="button" class="btn" @click="emit('cancel')">取消编辑</button>
      <button v-if="editing" type="button" class="btn danger" @click="emit('delete')">删除条目</button>
      <span v-if="savedTitle && !editing" class="hint">已存：{{ savedTitle }}</span>
      <span v-else-if="!editing" class="hint">正文可空，标题与分支必填</span>
    </div>
  </section>
</template>

<style scoped>
.editor {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 12px 14px;
  gap: 10px;
}

.ed-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.title-input {
  flex: 1;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
  background: none;
  border: 0;
  outline: none;
  font-family: inherit;
}

.title-input::placeholder {
  color: var(--dim);
  font-weight: 500;
}

.segbtn {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 3px;
  border: 1px solid var(--line-strong);
  color: var(--dim);
}

.segbtn.on {
  color: var(--text);
  border-color: rgba(216, 166, 87, 0.45);
  background: rgba(216, 166, 87, 0.1);
}

.ed-meta {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  align-items: center;
}

.pill {
  font-size: 10px;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--line-strong);
  color: var(--muted);
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.role-pill {
  opacity: 0.55;
}

.role-pill.on {
  opacity: 1;
  color: var(--text);
  border-color: color-mix(in srgb, currentColor 40%, var(--line-strong));
}

.pill .d {
  width: 5px;
  height: 5px;
  border-radius: 50%;
}

.select-pill {
  gap: 5px;
}

.select-pill select {
  background: none;
  border: none;
  color: var(--text);
  font-size: 10px;
  font-family: inherit;
  outline: none;
  padding: 0;
}

.select-pill select option {
  background: var(--panel-2);
  color: var(--text);
}

.ghost {
  cursor: pointer;
}

.ghost:hover {
  color: var(--accent);
  border-color: rgba(216, 166, 87, 0.45);
}

.spacer {
  flex: 1;
}

.body-input {
  flex: 1;
  min-height: 120px;
  width: 100%;
  resize: none;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 10px 12px;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.7;
  outline: none;
  user-select: text;
}

.body-input:focus {
  border-color: rgba(216, 166, 87, 0.4);
}

.preview {
  flex: 1;
  min-height: 120px;
  overflow: auto;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 10px 12px;
  font-size: 12px;
  user-select: text;
}

.preview :deep(p) {
  margin: 5px 0;
}

.preview :deep(h2),
.preview :deep(h3),
.preview :deep(h4) {
  font-size: 14px;
  margin: 8px 0 4px;
  color: var(--text);
}

.preview :deep(code) {
  font-family: var(--font-mono);
  font-size: 11px;
  background: rgba(255, 255, 255, 0.06);
  padding: 0 4px;
  border-radius: 2px;
}

.preview :deep(ul) {
  padding-left: 16px;
  list-style: disc;
}

.preview :deep(a) {
  color: var(--accent);
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn {
  font-size: 11px;
  padding: 4px 12px;
  border-radius: 3px;
  border: 1px solid var(--line-strong);
  color: var(--muted);
}

.btn.primary {
  background: rgba(216, 166, 87, 0.14);
  border-color: rgba(216, 166, 87, 0.5);
  color: var(--accent);
}

.btn.danger {
  color: #e08585;
  border-color: rgba(214, 96, 96, 0.4);
}

.btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.hint {
  font-size: 10px;
  color: var(--dim);
}
</style>
