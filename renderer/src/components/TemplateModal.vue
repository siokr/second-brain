<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NAME_MAX_CHARS, TEMPLATE_FIELD_LABEL, type Template, type TemplateFieldType } from '@shared/domain'
import type { TemplateFieldPayload } from '@shared/ipc'
import NavIcon from './NavIcon.vue'
import SelectField, { type SelectOption } from './SelectField.vue'

interface FieldRow {
  key: string
  label: string
  type: TemplateFieldType
  optionsText: string
  max: number
}

const props = defineProps<{
  open: boolean
  template: Template | null
  templates: Template[]
  busy: boolean
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'save', payload: { id: string | null; name: string; fields: TemplateFieldPayload[] }): void
  (event: 'delete', templateId: string): void
  (event: 'merge', payload: { fromId: string; toId: string }): void
}>()

const name = ref('')
const rows = ref<FieldRow[]>([])
const mergeTargetId = ref('')

function newRow(): FieldRow {
  return { key: '', label: '', type: 'text', optionsText: '', max: 5 }
}

watch(
  () => [props.open, props.template] as const,
  ([open, template]) => {
    if (!open) return
    name.value = template?.name ?? ''
    rows.value =
      template?.fields.map((field) => ({
        key: field.key,
        label: field.label ?? '',
        type: field.type,
        optionsText: (field.options ?? []).join(', '),
        max: field.max ?? 5
      })) ?? []
    if (rows.value.length === 0) rows.value = [newRow()]
    mergeTargetId.value = ''
  },
  { immediate: true }
)

function addRow(): void {
  rows.value = [...rows.value, newRow()]
}

function removeRow(index: number): void {
  rows.value = rows.value.filter((_, i) => i !== index)
}

function submit(): void {
  const trimmed = name.value.trim()
  if (!trimmed) return

  const fields: TemplateFieldPayload[] = rows.value
    .filter((row) => row.key.trim())
    .map((row) => ({
      key: row.key.trim(),
      type: row.type,
      label: row.label.trim() || undefined,
      options:
        row.type === 'select'
          ? row.optionsText
              .split(',')
              .map((option) => option.trim())
              .filter(Boolean)
          : undefined,
      max: row.type === 'rating' ? Number(row.max) || 5 : undefined
    }))

  emit('save', { id: props.template?.id ?? null, name: trimmed, fields })
}

function merge(): void {
  const fromId = props.template?.id
  if (!fromId || !mergeTargetId.value) return
  emit('merge', { fromId, toId: mergeTargetId.value })
}

const others = (): Template[] => props.templates.filter((item) => item.id !== props.template?.id)

/** 字段类型下拉（自绘）：把类型表转成选项 */
const typeOptions: SelectOption[] = (Object.entries(TEMPLATE_FIELD_LABEL) as [TemplateFieldType, string][]).map(
  ([value, label]) => ({ value, label })
)

/** 合并目标下拉：第一项为空 = 还没选 */
const mergeOptions = computed<SelectOption[]>(() => [
  { value: '', label: '合并到…' },
  ...others().map((item) => ({ value: item.id, label: item.name }))
])
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <section class="modal">
      <header class="modal-head">
        <h2>模板 <span class="hint">{{ template ? '编辑字段' : '新建' }}</span></h2>
        <button
          type="button"
          class="ctl-btn x"
          data-test="template-close"
          title="关闭模板"
          aria-label="关闭模板"
          @click="emit('close')"
        >
          <NavIcon name="close" :size="13" />
        </button>
      </header>

      <input v-model="name" class="modal-title" placeholder="模板名，比如 抽卡记录" :maxlength="NAME_MAX_CHARS" />

      <div class="field-rows">
        <div v-for="(row, index) in rows" :key="index" class="field-row">
          <input v-model="row.key" class="k" placeholder="key（英文）" maxlength="40" />
          <input v-model="row.label" class="lab" placeholder="显示名（可选）" maxlength="40" />
          <SelectField v-model="row.type" :options="typeOptions" class="ty" ariaLabel="字段类型" />
          <input v-if="row.type === 'select'" v-model="row.optionsText" class="opt" placeholder="选项，逗号分隔" />
          <input
            v-if="row.type === 'rating'"
            v-model.number="row.max"
            class="opt"
            type="number"
            min="2"
            max="10"
          />
          <button
            type="button"
            class="ctl-btn x danger-icon"
            data-test="template-field-remove"
            title="删除字段"
            aria-label="删除字段"
            @click="removeRow(index)"
          >
            <NavIcon name="trash" :size="12" />
          </button>
        </div>
        <p v-if="!rows.length" class="hint">还没有字段</p>
      </div>

      <button type="button" class="btn-secondary" @click="addRow">+ 加字段</button>

      <div v-if="template && templates.length > 1" class="merge-row">
        <SelectField v-model="mergeTargetId" :options="mergeOptions" ariaLabel="合并到哪个模板" />
        <button type="button" class="btn-secondary" :disabled="!mergeTargetId" @click="merge">合并</button>
      </div>

      <footer class="modal-actions">
        <button type="button" class="btn-primary" :disabled="busy" @click="submit">保存</button>
        <button v-if="template" type="button" class="btn-danger" @click="emit('delete', template.id)">删除模板</button>
        <button type="button" class="btn-secondary" @click="emit('close')">取消</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(6, 8, 10, 0.66);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 30;
}

.modal {
  width: min(720px, 92vw);
  max-height: 86vh;
  overflow: auto;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.modal-head h2 {
  font-size: var(--fs-md);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  font-weight: 600;
}

.hint {
  font-size: var(--fs-xs);
  color: var(--dim);
  letter-spacing: 0;
  text-transform: none;
  font-weight: 400;
}

/*
 * 输入框与下拉的外观统一由 base.css 的控件层决定（S14b）。
 * 这里只保留版式：弹窗标题要更大更粗，字段行由 grid 排布。
 * 下拉的 class="ty" 只负责占住那一列宽度，不再设颜色/边框。
 */
.modal-title {
  font-size: var(--fs-lg);
  font-weight: 600;
  padding: 7px 9px;
}

.field-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-row {
  display: grid;
  grid-template-columns: 130px 130px 92px minmax(0, 1fr) 20px;
  gap: 6px;
  align-items: center;
}

.field-row .opt {
  grid-column: 4;
}

.field-row .ty {
  width: 100%;
}

.merge-row {
  display: flex;
  gap: 6px;
  border-top: 1px dashed var(--line);
  padding-top: 10px;
}

.merge-row :deep(.select-wrap) {
  flex: 1;
}

.modal-actions {
  display: flex;
  gap: 8px;
  border-top: 1px dashed var(--line);
  padding-top: 10px;
}

</style>
