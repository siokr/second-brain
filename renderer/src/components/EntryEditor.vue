<script setup lang="ts">
/**
 * 编辑器（U14 / U16 / U19）。
 *
 * S4.6 的三处改动：
 * - 分支名从死文字 `<span class="pill">` 变成可点按钮，唤出浮层树（U16）
 * - 标题栏右侧加 inspector 开关；打开时编辑器让出 300px（U19）
 * - 「删除条目」从动作条移进右上角 ⋯ 菜单；动作条只留一个主要按钮（U14 / U11）
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { SECURITY_LEVELS, type FieldValue, type Role, type SecurityLevel, type Template } from '@shared/domain'
import { SECURITY_LABEL } from '../lib/format'
import { roleColor } from '../lib/colors'
import { renderMarkdown } from '../lib/markdown'
import FieldTable from './FieldTable.vue'
import NavIcon from './NavIcon.vue'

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
  /** 有选中条目时才允许开 inspector（没条目就没有附件/引用可看） */
  canInspect: boolean
  inspectorOpen: boolean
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
  (event: 'open-branch-picker'): void
  (event: 'toggle-inspector'): void
}>()

const preview = ref(false)
const menuOpen = ref(false)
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

function onDelete(): void {
  menuOpen.value = false
  emit('delete')
}

const menuWrap = ref<HTMLElement | null>(null)

/** 点外部 / Esc 关菜单：只靠 mouseleave 在触控板与窄屏上收不起来 */
function onDocPointerDown(event: MouseEvent): void {
  if (!menuOpen.value) return
  if (menuWrap.value?.contains(event.target as Node)) return
  menuOpen.value = false
}

function onDocKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && menuOpen.value) {
    event.stopPropagation()
    menuOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', onDocPointerDown)
  document.addEventListener('keydown', onDocKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocPointerDown)
  document.removeEventListener('keydown', onDocKeydown)
})
</script>

<template>
  <section class="editor">
    <div class="ed-head">
      <input class="title-input" :value="title" placeholder="标题" maxlength="200" @input="onTitle" />

      <button type="button" class="segbtn" :class="{ on: !preview }" @click="preview = false">编辑</button>
      <button type="button" class="segbtn" :class="{ on: preview }" @click="preview = true">预览</button>

      <button
        type="button"
        class="head-btn"
        :class="{ on: inspectorOpen }"
        :disabled="!canInspect"
        :title="canInspect ? (inspectorOpen ? '收起附件与引用（Esc）' : '展开附件与引用') : '先保存或选中一条条目'"
        :aria-pressed="inspectorOpen"
        data-test="inspector-toggle"
        @click="emit('toggle-inspector')"
      >
        <NavIcon name="panel" :size="14" />
      </button>

      <div ref="menuWrap" class="menu-wrap">
        <button
          type="button"
          class="head-btn"
          title="更多"
          aria-haspopup="menu"
          :aria-expanded="menuOpen"
          data-test="editor-menu"
          @click="menuOpen = !menuOpen"
        >
          <NavIcon name="more" :size="14" />
        </button>
        <div v-if="menuOpen" class="menu" role="menu">
          <button type="button" class="menu-item" role="menuitem" @click="emit('open-templates'); menuOpen = false">
            <NavIcon name="pencil" :size="12" />模板管理
          </button>
          <button
            v-if="editing"
            type="button"
            class="menu-item"
            role="menuitem"
            @click="menuOpen = false; emit('cancel')"
          >
            取消编辑
          </button>
          <div v-if="editing" class="menu-sep" />
          <button v-if="editing" type="button" class="menu-item danger" role="menuitem" @click="onDelete">
            <NavIcon name="trash" :size="12" />删除条目
          </button>
        </div>
      </div>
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

      <!-- 分支名：可点，唤出浮层树（U16） -->
      <button
        type="button"
        class="pill branch-pill"
        :title="`选择分支（当前：${branchName || '未选'}）`"
        data-test="branch-picker"
        @click="emit('open-branch-picker')"
      >
        <span class="bname">{{ branchName || '未选分支' }}</span>
        <NavIcon name="chevron" :size="8" class="caret" />
      </button>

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

    <!-- 动作条：全屏一个主要按钮（U14 四层分级） -->
    <div class="actions">
      <button type="button" class="btn-primary" :disabled="!canSave || busy" @click="emit('save')">
        {{ busy ? '保存中…' : editing ? '保存修改' : '保存条目' }}
      </button>
      <span v-if="savedTitle && !editing" class="hint">已存：{{ savedTitle }}</span>
      <span v-else-if="!editing" class="hint">正文可空，标题与分支必填</span>
      <span v-else class="hint">改完点保存；删除在右上角 ⋯ 里</span>
    </div>
  </section>
</template>

<style scoped>
.editor {
  /* inspector 打开时由父级给 padding-right，这里只负责铺满 */
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  padding: 12px 14px;
  gap: 10px;
  position: relative;
}

.ed-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.title-input {
  flex: 1;
  min-width: 0;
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

.head-btn {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border-radius: 3px;
  color: var(--dim);
  flex: 0 0 24px;
}

.head-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.07);
  color: var(--text);
}

.head-btn.on {
  color: var(--accent);
  background: rgba(216, 166, 87, 0.12);
}

.head-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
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

.branch-pill {
  max-width: 200px;
  cursor: pointer;
}

.branch-pill:hover {
  color: var(--accent);
  border-color: rgba(216, 166, 87, 0.45);
}

.bname {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.caret {
  transform: rotate(90deg);
  opacity: 0.7;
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
  flex: 0 0 auto;
}

.hint {
  font-size: 10px;
  color: var(--dim);
}
</style>
