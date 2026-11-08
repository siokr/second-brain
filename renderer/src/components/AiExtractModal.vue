<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { NAME_MAX_CHARS, SECURITY_LEVELS, type Branch, type FieldValue, type Role, type Template } from '@shared/domain'
import type { AiProposalDraft } from '@shared/ai'
import { SECURITY_LABEL } from '../lib/format'
import SelectField, { type SelectOption } from './SelectField.vue'
import FieldTable from './FieldTable.vue'
import NavIcon from './NavIcon.vue'

const props = defineProps<{
  open: boolean
  roleId: string
  branchId: string | null
  branchName: string
  branchSensitive: boolean
  branches: Branch[]
  templates: Template[]
  roles: Role[]
  keyConfigured: boolean
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'applied', entry: import('@shared/domain').Entry): void
}>()

const state = reactive({
  text: '',
  loading: false,
  saving: false,
  error: null as string | null,
  blocked: null as string | null
})

const draft = ref<AiProposalDraft | null>(null)

watch(
  () => props.open,
  (open) => {
    if (!open) return
    state.text = ''
    state.loading = false
    state.saving = false
    state.error = null
    state.blocked = props.branchSensitive
      ? `「${props.branchName}」是加密/严密分支，不调用云端 AI，请手动录入`
      : null
    draft.value = null
  },
  { immediate: true }
)

/** 分支 id → 「根 / 子」路径标签 */
const branchOptions = computed(() => {
  const byId = new Map(props.branches.map((branch) => [branch.id, branch]))
  return props.branches
    .filter((branch) => branch.roleId === props.roleId)
    .map((branch) => {
      const path: string[] = [branch.name]
      let parent = branch.parentId ? byId.get(branch.parentId) : undefined
      while (parent) {
        path.unshift(parent.name)
        parent = parent.parentId ? byId.get(parent.parentId) : undefined
      }
      return { id: branch.id, label: path.join(' / ') }
    })
})

const activeFields = computed(() => {
  if (!draft.value) return []
  const existing = props.templates.find((template) => template.id === draft.value?.templateId)
  return existing?.fields ?? draft.value.newTemplate?.fields ?? []
})

const draftBranchLabel = computed(() => {
  if (!draft.value) return ''
  if (draft.value.branchId) {
    return branchOptions.value.find((option) => option.id === draft.value?.branchId)?.label ?? ''
  }
  return draft.value.newBranchName ? `新建：${draft.value.newBranchName}` : ''
})

async function extract(): Promise<void> {
  const text = state.text.trim()
  if (!text) {
    state.error = '先贴一段文字'
    return
  }
  state.loading = true
  state.error = null
  state.blocked = null
  try {
    const result = await window.bridge.aiExtract({
      text,
      roleId: props.roleId,
      branchId: props.branchId
    })
    if (!result.ok) {
      state.blocked = result.reason
      draft.value = null
      return
    }
    draft.value = result.draft
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err)
  } finally {
    state.loading = false
  }
}

async function apply(): Promise<void> {
  if (!draft.value) return
  state.saving = true
  state.error = null
  try {
    // 过桥传普通值（D29）
    const entry = await window.bridge.aiApply({
      draft: JSON.parse(JSON.stringify(draft.value)) as AiProposalDraft,
      roleId: props.roleId
    })
    emit('applied', entry)
    emit('close')
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err)
  } finally {
    state.saving = false
  }
}

function onBranchChange(value: string): void {
  if (!draft.value) return
  if (value === '__new__') {
    draft.value.branchId = null
    if (!draft.value.newBranchName) draft.value.newBranchName = ''
    draft.value.newBranchParentId = props.branchId
  } else {
    draft.value.branchId = value || null
    draft.value.newBranchName = null
  }
}

function onTemplateChange(value: string): void {
  if (!draft.value) return
  if (value === '__new__') {
    draft.value.templateId = null
    if (!draft.value.newTemplate) draft.value.newTemplate = { name: '', fields: [{ key: 'note', type: 'text' }] }
  } else {
    draft.value.templateId = value || null
    draft.value.newTemplate = null
    draft.value.fields = {}
  }
}

function onFieldUpdate(payload: { key: string; value: FieldValue }): void {
  if (!draft.value) return
  draft.value.fields = { ...draft.value.fields, [payload.key]: payload.value }
}

const branchSelectValue = computed(() => {
  if (!draft.value) return ''
  return draft.value.branchId ?? '__new__'
})

const templateSelectValue = computed(() => {
  if (!draft.value) return ''
  if (draft.value.templateId) return draft.value.templateId
  return draft.value.newTemplate ? '__new__' : ''
})

/* 三处自绘下拉的选项。分支/模板都带一条「＋ 新建…」作为最后一项 */
const branchSelectOptions = computed<SelectOption[]>(() => [
  ...branchOptions.value.map((option) => ({ value: option.id, label: option.label })),
  { value: '__new__', label: '＋ 新建分支' }
])

const templateSelectOptions = computed<SelectOption[]>(() => [
  { value: '', label: '无模板' },
  ...props.templates.map((template) => ({ value: template.id, label: template.name })),
  { value: '__new__', label: '＋ 新建模板' }
])

const securityOptions: SelectOption[] = SECURITY_LEVELS.map((level) => ({
  value: level,
  label: SECURITY_LABEL[level]
}))

</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <section class="modal">
      <header class="modal-head">
        <h2>AI 提取 <span class="hint">草稿必须你确认后才入库</span></h2>
        <button type="button" class="x" title="关闭" aria-label="关闭" @click="emit('close')"><NavIcon name="close" :size="13" /></button>
      </header>

      <p v-if="state.blocked" class="blocked">⚠ {{ state.blocked }}</p>

      <template v-if="!state.blocked">
        <textarea
          v-model="state.text"
          class="input-text"
          maxlength="4000"
          placeholder="把一段随手记的文字贴进来，AI 会整理成一条结构化记忆（标题 / 分支 / 模板 / 字段）"
        />
        <div class="row">
          <span class="hint">{{ state.text.length }} / 4000</span>
          <span class="spacer" />
          <button type="button" class="btn-primary" :disabled="state.loading || !state.text.trim()" @click="extract">
            {{ state.loading ? '提取中…' : 'AI 提取' }}
          </button>
        </div>

        <p v-if="!keyConfigured" class="hint warn">还没配 API key：左下角齿轮 → 设置 → AI</p>

        <div v-if="draft" class="draft">
          <div class="field-line">
            <label>标题</label>
            <input v-model="draft.title" maxlength="200" />
          </div>

          <div class="field-line">
            <label>分支</label>
            <SelectField
              :model-value="branchSelectValue"
              :options="branchSelectOptions"
              ariaLabel="入库到哪个分支"
              @update:model-value="onBranchChange"
            />
          </div>
          <div v-if="!draft.branchId" class="field-line">
            <label>新分支名</label>
            <input v-model="draft.newBranchName" placeholder="新分支名" :maxlength="NAME_MAX_CHARS" />
          </div>

          <div class="field-line">
            <label>模板</label>
            <SelectField
              :model-value="templateSelectValue"
              :options="templateSelectOptions"
              ariaLabel="用哪个模板"
              @update:model-value="onTemplateChange"
            />
          </div>
          <div v-if="draft.newTemplate" class="field-line">
            <label>新模板名</label>
            <input v-model="draft.newTemplate.name" placeholder="模板名" :maxlength="NAME_MAX_CHARS" />
          </div>

          <div class="field-line">
            <label>密级</label>
            <SelectField v-model="draft.security" :options="securityOptions" ariaLabel="密级" />
          </div>

          <div class="field-line">
            <label>摘要</label>
            <input v-model="draft.summary" maxlength="200" placeholder="一句话说明" />
          </div>

          <FieldTable
            v-if="activeFields.length"
            :fields="activeFields"
            :model="draft.fields"
            @update="(key, value) => onFieldUpdate({ key, value })"
          />

          <div class="actions">
            <button type="button" class="btn-primary" :disabled="state.saving" @click="apply">
              {{ state.saving ? '入库中…' : '确认入库' }}
            </button>
            <button type="button" class="btn-secondary" @click="draft = null">丢弃草稿</button>
            <span class="hint">目标：{{ draftBranchLabel || '未选' }}</span>
          </div>
        </div>

        <p v-if="state.error" class="error">{{ state.error }}</p>
      </template>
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
  max-height: 88vh;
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

.hint.warn {
  color: var(--warn);
}

.input-text {
  min-height: 110px;
  resize: vertical;
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: var(--fs-md);
  line-height: 1.7;
  padding: 8px 10px;
  outline: none;
}

.row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.spacer {
  flex: 1;
}

.draft {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-top: 1px dashed var(--line);
  padding-top: 10px;
}

.field-line {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}

.field-line label {
  font-size: var(--fs-sm);
  color: var(--dim);
}

/* 输入框 / 下拉的外观由 base.css 的控件层决定（S14b），这里只管占满剩余宽度 */
.field-line :deep(.select-wrap) {
  flex: 1;
  min-width: 0;
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
  border-top: 1px dashed var(--line);
  padding-top: 10px;
}

.x {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: var(--ctl-radius);
  color: var(--muted);
}

.blocked {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid rgba(217, 140, 95, 0.45);
  border-radius: 4px;
  background: rgba(217, 140, 95, 0.1);
  color: var(--warn);
  font-size: var(--fs-md);
}

.error {
  margin: 0;
  font-size: var(--fs-md);
  color: #f0b3b3;
}
</style>
