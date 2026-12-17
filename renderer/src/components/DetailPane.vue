<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Attachment, Branch, Entry } from '@shared/domain'
import type { RefDetail, SideEntry } from '@shared/ipc'
import { clamp01 } from '@shared/weight'
import { formatSize } from '../lib/format'
import NavIcon from './NavIcon.vue'
import SelectField, { type SelectOption } from './SelectField.vue'

const props = defineProps<{
  entryId: string | null
  primaryBranchId: string | null
  attachments: Attachment[]
  refs: RefDetail[]
  sideEntries: SideEntry[]
  sideHaveLocked?: boolean
  visibleOnly?: boolean
  branches: Branch[]
  busy: boolean
  section: 'attachments' | 'references'
}>()

const emit = defineEmits<{
  (event: 'add-files', files: FileList): void
  (event: 'add-ref', payload: { branchId: string; note: string | null }): void
  (event: 'remove-ref', refId: string): void
  (event: 'set-weight', payload: { refId: string; weight: number | null }): void
  (event: 'select-entry', entry: Entry): void
}>()

const refBranchId = ref('')
const refNote = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

const addableBranches = computed(() => props.branches.filter((branch) => branch.id !== props.primaryBranchId))

/** 引用挂载目标的下拉选项（自绘，S14b） */
const branchOptions = computed<SelectOption[]>(() =>
  addableBranches.value.map((branch) => ({ value: branch.id, label: branch.name }))
)

function onDrop(event: DragEvent): void {
  const files = event.dataTransfer?.files
  if (files && files.length > 0) emit('add-files', files)
}

function onPick(event: Event): void {
  const files = (event.target as HTMLInputElement).files
  if (files && files.length > 0) emit('add-files', files)
}

function submitRef(): void {
  if (!refBranchId.value) return
  emit('add-ref', { branchId: refBranchId.value, note: refNote.value.trim() || null })
  refBranchId.value = ''
  refNote.value = ''
}

function changeWeight(ref: RefDetail, event: Event): void {
  const raw = (event.target as HTMLInputElement).value.trim()
  emit('set-weight', { refId: ref.id, weight: raw === '' ? null : Number(raw) })
}

function pct(weight: number): string {
  return `${Math.round(clamp01(weight) * 100)}%`
}
</script>

<template>
  <div class="detail">
    <template v-if="section === 'attachments'">
    <!-- 只留「附件」：右边原来有个写死的 sha256 表头，底下根本没有这一列（de-slop 删除项） -->
    <div class="sec-h"><span>附件</span></div>
    <div class="dbox">
      <div class="drop" @dragover.prevent @drop.prevent="onDrop" @click="fileInput?.click()">
        <span v-if="!entryId">先保存条目，再拖文件</span>
        <span v-else>把文件拖进来，或点这里选</span>
        <input ref="fileInput" type="file" multiple hidden @change="onPick" />
      </div>
      <div v-for="attachment in attachments" :key="attachment.id" class="attach">
        <span class="thumb" />
        <span class="meta">{{ attachment.filename }}</span>
        <span class="sz">{{ formatSize(attachment.size) }}</span>
      </div>
    </div>
    </template>

    <template v-else>
    <div class="sec-h"><span>旁支引用</span><span class="mono">{{ refs.length }}</span></div>
    <div class="dbox">
      <div v-for="ref in refs" :key="ref.id" class="ref">
        <span>↳</span>
        <span class="ref-name">{{ ref.branchName }}</span>
        <span class="bar"><i :style="{ width: pct(ref.weight) }" /></span>
        <input
          class="w-input"
          type="number"
          min="0"
          max="1"
          step="0.05"
          :value="ref.weightManual ?? ''"
          :placeholder="ref.autoWeight.toFixed(2)"
          :title="`自动 ${ref.autoWeight.toFixed(2)}；填 0–1 覆盖，清空回到自动`"
          @change="changeWeight(ref, $event)"
        />
        <button type="button" class="ctl-btn x" title="移除" aria-label="移除" @click="emit('remove-ref', ref.id)"><NavIcon name="close" :size="10" /></button>
      </div>
      <p v-if="!refs.length" class="empty">{{ entryId ? '还没有挂到别的分支' : '选中条目后显示' }}</p>

      <div v-if="entryId" class="add-ref">
        <SelectField
          v-model="refBranchId"
          :options="branchOptions"
          placeholder="挂到哪个分支…"
          ariaLabel="挂到哪个分支"
          class="ref-branch"
        />
        <input v-model="refNote" placeholder="为什么挂这里（可选）" maxlength="200" />
        <button type="button" class="btn-secondary" :disabled="!refBranchId || busy" @click="submitRef">挂上</button>
      </div>
    </div>

    <div class="sec-h"><span>旁支条目</span><span class="mono">{{ visibleOnly ? '可见 ' : '' }}{{ sideEntries.length }}</span></div>
    <div class="dbox">
      <div
        v-for="item in sideEntries"
        :key="item.refId"
        class="ref clickable"
        @click="emit('select-entry', item.entry)"
      >
        <span>·</span>
        <span class="ref-name">{{ item.entry.title }}</span>
        <span class="bar"><i :style="{ width: pct(item.weight) }" /></span>
        <span class="w">{{ item.weight.toFixed(2) }}</span>
      </div>
      <p v-if="sideHaveLocked" class="empty locked-placeholder">解锁后可见</p>
      <p v-if="!sideEntries.length && !sideHaveLocked" class="empty">这个分支还没有旁支条目</p>
    </div>
    </template>
  </div>
</template>

<style scoped>
/*
 * 覆盖式 inspector（U19）：不再常驻第四列。
 * S4.5 这里是 width:280px + flex:0 0 280px，会把编辑器永远压在 664px。
 * 宽度取 --inspector-w（与编辑器让出的 padding-right 同源），
 * 改宽度只改 base.css 一处，不会出现「正文被盖住 20px」这种静默错位。
 */
.detail {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--bg);
  border-left: 1px solid var(--line);
}

.insp-head {
  height: 32px;
  flex: 0 0 32px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px 0 12px;
  border-bottom: 1px solid var(--line);
  background: var(--panel-2);
  font-size: var(--fs-xs);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--dim);
  position: sticky;
  top: 0;
  z-index: 1;
}

.insp-head .close {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 3px;
  color: var(--dim);
}

.insp-head .close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text);
}

.sec-h {
  height: 30px;
  flex: 0 0 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-xs);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--dim);
  background: var(--panel);
}

.mono {
  font-family: var(--font-mono);
  letter-spacing: 0;
}

.dbox {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-bottom: 1px solid var(--line);
}

.drop {
  border: 1px dashed var(--line-strong);
  border-radius: 4px;
  padding: 14px 10px;
  text-align: center;
  font-size: var(--fs-sm);
  color: var(--dim);
  cursor: pointer;
}

.drop:hover {
  border-color: var(--accent-line);
  color: var(--muted);
}

.attach {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fs-sm);
  color: var(--muted);
  padding: 3px 0;
}

.attach .thumb {
  width: 18px;
  height: 18px;
  border-radius: 3px;
  background: var(--panel-2);
  border: 1px solid var(--line-strong);
}

.attach .meta {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attach .sz {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--dim);
}

.ref {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-sm);
  color: var(--muted);
  padding: 3px 0;
}

.ref.clickable {
  cursor: pointer;
}

.ref.clickable:hover .ref-name {
  color: var(--accent);
}

.ref-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.w-input {
  width: 44px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 2px;
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  padding: 0 2px;
  height: 16px;
  text-align: right;
  outline: none;
  flex: 0 0 44px;
}

.w-input:hover,
.w-input:focus {
  border-color: var(--line-strong);
}

.bar {
  width: 30px;
  height: 2px;
  background: var(--line-strong);
  border-radius: 2px;
  overflow: hidden;
  display: block;
  flex: 0 0 30px;
}

.bar i {
  display: block;
  height: 100%;
  background: var(--accent);
}

.w {
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--accent);
  width: 26px;
  text-align: right;
}


.x:hover {
  color: #e08585;
}

.empty {
  font-size: var(--fs-sm);
  color: var(--dim);
}

.add-ref {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 4px;
  border-top: 1px dashed var(--line);
}

/* 输入框 / 下拉的外观由 base.css 的控件层决定（S14b），这里只让它占满宽度 */
.add-ref :deep(.select-wrap) {
  width: 100%;
}

.btn-secondary {
  font-size: var(--fs-xs);
  padding: 3px 10px;
  align-self: flex-start;
}

.btn-secondary:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
