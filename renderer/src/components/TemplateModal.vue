<script setup lang="ts">
import { ref, watch } from 'vue'
import { TEMPLATE_FIELD_LABEL, type Template, type TemplateFieldType } from '@shared/domain'
import type { TemplateFieldPayload } from '@shared/ipc'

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
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <section class="modal">
      <header class="modal-head">
        <h2>模板 <span class="hint">{{ template ? '编辑字段' : '新建' }}</span></h2>
        <button type="button" class="x" @click="emit('close')">✕</button>
      </header>

      <input v-model="name" class="modal-title" placeholder="模板名，比如 抽卡记录" maxlength="60" />

      <div class="field-rows">
        <div v-for="(row, index) in rows" :key="index" class="field-row">
          <input v-model="row.key" class="k" placeholder="key（英文）" maxlength="40" />
          <input v-model="row.label" class="lab" placeholder="显示名（可选）" maxlength="40" />
          <select v-model="row.type" class="ty">
            <option v-for="(label, type) in TEMPLATE_FIELD_LABEL" :key="type" :value="type">{{ label }}</option>
          </select>
          <input v-if="row.type === 'select'" v-model="row.optionsText" class="opt" placeholder="选项，逗号分隔" />
          <input
            v-if="row.type === 'rating'"
            v-model.number="row.max"
            class="opt"
            type="number"
            min="2"
            max="10"
          />
          <button type="button" class="x" @click="removeRow(index)">✕</button>
        </div>
        <p v-if="!rows.length" class="hint">还没有字段</p>
      </div>

      <button type="button" class="btn" @click="addRow">+ 加字段</button>

      <div v-if="template && templates.length > 1" class="merge-row">
        <select v-model="mergeTargetId">
          <option value="">合并到…</option>
          <option v-for="item in others()" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
        <button type="button" class="btn" :disabled="!mergeTargetId" @click="merge">合并</button>
      </div>

      <footer class="modal-actions">
        <button type="button" class="btn primary" :disabled="busy" @click="submit">保存</button>
        <button v-if="template" type="button" class="btn danger" @click="emit('delete', template.id)">删除模板</button>
        <button type="button" class="btn" @click="emit('close')">取消</button>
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
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  font-weight: 600;
}

.hint {
  font-size: 10px;
  color: var(--dim);
  letter-spacing: 0;
  text-transform: none;
  font-weight: 400;
}

.modal-title {
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
  padding: 7px 9px;
  outline: none;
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

.field-row input,
.merge-row select {
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 3px;
  color: var(--text);
  font-size: 12px;
  padding: 4px 7px;
  outline: none;
}

.merge-row {
  display: flex;
  gap: 6px;
  border-top: 1px dashed var(--line);
  padding-top: 10px;
}

.merge-row select {
  flex: 1;
}

.modal-actions {
  display: flex;
  gap: 8px;
  border-top: 1px dashed var(--line);
  padding-top: 10px;
}

.btn {
  font-size: 11px;
  padding: 4px 12px;
  border-radius: 3px;
  border: 1px solid var(--line-strong);
  color: var(--muted);
  align-self: flex-start;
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

.x {
  color: var(--dim);
  font-size: 11px;
}
</style>
