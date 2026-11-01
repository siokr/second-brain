<script setup lang="ts">
import type { FieldValue, TemplateField } from '@shared/domain'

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
        <select
          :id="`f-${field.key}`"
          class="control"
          :value="(valueOf(field) as string) ?? ''"
          @change="(e) => emit('update', field.key, ((e.target as HTMLSelectElement).value || null))"
        >
          <option value="">未选</option>
          <option v-for="option in field.options ?? []" :key="option" :value="option">{{ option }}</option>
        </select>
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
  background: #0f1216;
}

.row {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}

.label {
  font-size: 12px;
  color: var(--muted);
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.type {
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--dim);
  text-transform: uppercase;
}

.control {
  background: #12161b;
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--text);
  font-size: 13px;
  padding: 5px 8px;
  font-family: inherit;
  outline: none;
}

.control:focus {
  border-color: rgba(216, 166, 87, 0.45);
}

.check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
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
  font-size: 16px;
  cursor: pointer;
  padding: 0 1px;
  line-height: 1;
}

.star.on {
  color: var(--accent);
}

.dim {
  color: var(--dim);
  font-size: 11px;
  font-family: var(--font-mono);
}

.hint {
  font-size: 12px;
  color: var(--dim);
}
</style>
