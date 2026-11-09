<script setup lang="ts">
import type { FieldValue, TemplateField } from '@shared/domain'
import SelectField, { type SelectOption } from './SelectField.vue'

/** 下拉字段的选项：第一项「未选」对应 null，其余来自模板定义 */
function selectOptions(field: TemplateField): SelectOption[] {
  return [
    { value: '', label: '未选' },
    ...(field.options ?? []).map((option) => ({ value: option, label: option }))
  ]
}

const props = defineProps<{
  fields: TemplateField[]
  model: Record<string, FieldValue>
}>()

const emit = defineEmits<{
  (event: 'update', key: string, value: FieldValue): void
}>()

function valueOf(field: TemplateField): FieldValue {
  return props.model[field.key] ?? null
}

function labelOf(field: TemplateField): string {
  return field.label?.trim() || field.key
}

function onNumber(field: TemplateField, event: Event): void {
  const raw = (event.target as HTMLInputElement).value.trim()
  emit('update', field.key, raw === '' ? null : Number(raw))
}

function onText(field: TemplateField, event: Event): void {
  emit('update', field.key, (event.target as HTMLInputElement).value)
}

function onBoolean(field: TemplateField, event: Event): void {
  emit('update', field.key, (event.target as HTMLInputElement).checked)
}

function onRating(field: TemplateField, score: number): void {
  const current = Number(valueOf(field) ?? 0)
  emit('update', field.key, current === score ? null : score)
}
</script>

<template>
  <div v-if="fields.length" class="table">
    <div v-for="field in fields" :key="field.key" class="row">
      <label class="label" :for="`f-${field.key}`">
        {{ labelOf(field) }}
        <span class="type">{{ field.type }}</span>
      </label>

      <template v-if="field.type === 'text'">
        <input
          :id="`f-${field.key}`"
          class="control"
          type="text"
          :value="(valueOf(field) as string) ?? ''"
          @input="onText(field, $event)"
        />
      </template>

      <template v-else-if="field.type === 'number'">
        <input
          :id="`f-${field.key}`"
          class="control"
          type="number"
          :value="valueOf(field) ?? ''"
          @input="onNumber(field, $event)"
        />
      </template>

      <template v-else-if="field.type === 'date'">
        <input
          :id="`f-${field.key}`"
          class="control"
          type="date"
          :value="(valueOf(field) as string) ?? ''"
          @input="onText(field, $event)"
        />
      </template>

      <template v-else-if="field.type === 'boolean'">
        <label class="check">
          <input
            :id="`f-${field.key}`"
            type="checkbox"
            :checked="Boolean(valueOf(field))"
            @change="onBoolean(field, $event)"
          />
          <span>{{ Boolean(valueOf(field)) ? '是' : '否' }}</span>
        </label>
      </template>

      <template v-else-if="field.type === 'select'">
        <SelectField
          :id="`f-${field.key}`"
          class="control"
          :model-value="(valueOf(field) as string) ?? ''"
          :options="selectOptions(field)"
          :ariaLabel="field.label"
          @update:model-value="(value) => emit('update', field.key, value || null)"
        />
      </template>

      <template v-else-if="field.type === 'rating'">
        <div class="stars">
          <button
            v-for="score in field.max ?? 5"
            :key="score"
            type="button"
            class="star"
            :class="{ on: Number(valueOf(field) ?? 0) >= score }"
            :title="`${score} 分`"
            @click="onRating(field, score)"
          >
            ★
          </button>
          <span class="dim">{{ valueOf(field) ?? '—' }}</span>
        </div>
      </template>
    </div>
  </div>
  <p v-else class="hint">这个模板还没有字段</p>
</template>

<style scoped>
.table {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 10px 12px;
  background: var(--ctl-box);
}

.row {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}

.label {
  font-size: var(--fs-md);
  color: var(--muted);
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.type {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--dim);
  text-transform: uppercase;
}

/* 输入框 / 下拉的外观统一由 base.css 的控件层决定（S14b）；这里只管占位宽度 */
.control {
  width: 100%;
}

.check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-md);
  color: var(--muted);
  cursor: pointer;
}

.stars {
  display: flex;
  align-items: center;
  gap: 3px;
}

.star {
  background: none;
  border: none;
  color: var(--line-strong);
  font-size: var(--fs-xl);
  cursor: pointer;
  padding: 0 1px;
  line-height: 1;
}

.star.on {
  color: var(--accent);
}

.dim {
  color: var(--dim);
  font-size: var(--fs-sm);
  font-family: var(--font-mono);
}

.hint {
  font-size: var(--fs-md);
  color: var(--dim);
}
</style>
