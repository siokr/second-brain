<script setup lang="ts">
/** 无状态的条目属性表单：草稿值与更新逻辑均由父级持有。 */
import { computed } from 'vue'
import { SECURITY_LEVELS, type FieldValue, type Role, type SecurityLevel, type Template } from '@shared/domain'
import { roleColor } from '../lib/colors'
import { SECURITY_LABEL } from '../lib/format'
import FieldTable from './FieldTable.vue'
import NavIcon from './NavIcon.vue'
import SelectField, { type SelectOption } from './SelectField.vue'

const props = defineProps<{
  security: SecurityLevel
  roleIds: string[]
  templateId: string
  fields: Record<string, FieldValue>
  templates: Template[]
  roles: Role[]
  activeTemplate: Template | null
  branchName: string
  expanded: boolean
}>()

const emit = defineEmits<{
  (event: 'security-change', value: SecurityLevel): void
  (event: 'template-change', value: string): void
  (event: 'role-toggle', payload: { roleId: string; on: boolean }): void
  (event: 'field-update', payload: { key: string; value: FieldValue }): void
  (event: 'open-branch-picker'): void
}>()

const templateOptions = computed<SelectOption[]>(() => [
  { value: '', label: '无' },
  ...props.templates.map((template) => ({ value: template.id, label: template.name }))
])

const securityOptions = computed<SelectOption[]>(() =>
  SECURITY_LEVELS.map((level) => ({ value: level, label: SECURITY_LABEL[level] }))
)
</script>

<template>
  <form class="entry-properties" data-test="entry-properties-form" @submit.prevent>
    <div v-show="expanded" class="ed-meta" data-test="editor-properties">
      <span class="meta-label">角色</span>
      <button
        v-for="role in roles"
        :key="role.id"
        type="button"
        class="pill role-pill"
        :class="{ on: roleIds.includes(role.id) }"
        :title="`同时属于：${role.name}`"
        @click="emit('role-toggle', { roleId: role.id, on: !roleIds.includes(role.id) })"
      >
        <i class="d" :style="{ background: roleColor(role) }" />{{ role.name }}
      </button>

      <span class="meta-label">分支</span>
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

      <span class="meta-label">模板</span>
      <SelectField
        :model-value="templateId"
        :options="templateOptions"
        variant="pill"
        ariaLabel="模板"
        @update:model-value="emit('template-change', $event)"
      />

      <span class="meta-label">密级</span>
      <SelectField
        :model-value="security"
        :options="securityOptions"
        variant="pill"
        ariaLabel="密级"
        @update:model-value="emit('security-change', $event as SecurityLevel)"
      />
    </div>

    <slot />

    <FieldTable
      v-if="activeTemplate"
      :fields="activeTemplate.fields"
      :model="fields"
      @update="(key, value) => emit('field-update', { key, value })"
    />
  </form>
</template>

<style scoped>
.entry-properties {
  display: contents;
}

.ed-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 0 10px;
}

.meta-label {
  font-size: var(--fs-sm);
  color: var(--dim);
  padding-left: 2px;
}

.pill {
  height: 24px;
  padding: 0 10px;
  font-size: var(--fs-md);
  border-radius: 999px;
  border: 1px solid var(--line-strong);
  color: var(--muted);
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.role-pill { opacity: 0.55; }
.role-pill.on {
  opacity: 1;
  color: var(--text);
  border-color: color-mix(in srgb, currentColor 40%, var(--line-strong));
}
.pill .d { width: 5px; height: 5px; border-radius: 50%; }
.branch-pill { max-width: 200px; cursor: pointer; }
.branch-pill:hover { color: var(--accent); border-color: var(--accent-line); }
.bname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.caret { transform: rotate(90deg); opacity: 0.7; }
</style>
