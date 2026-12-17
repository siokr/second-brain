<script setup lang="ts">
import type { Attachment, Branch, Entry, FieldValue, Role, SecurityLevel, Template } from '@shared/domain'
import type { RefDetail, SideEntry } from '@shared/ipc'
import DetailPane from './DetailPane.vue'
import EditorInspector, { type InspectorTab } from './EditorInspector.vue'
import EditorPropertiesPopover from './EditorPropertiesPopover.vue'
import EntryProperties from './EntryProperties.vue'
import EntryHistoryPanel from './EntryHistoryPanel.vue'

defineProps<{
  popoverOpen: boolean
  inspectorVisible: boolean
  inspectorTab: InspectorTab
  security: SecurityLevel
  roleIds: string[]
  templateId: string
  fields: Record<string, FieldValue>
  templates: Template[]
  roles: Role[]
  activeTemplate: Template | null
  branchName: string
  entryId: string | null
  primaryBranchId: string | null
  attachments: Attachment[]
  refs: RefDetail[]
  sideEntries: SideEntry[]
  sideHaveLocked?: boolean
  visibleOnly?: boolean
  branches: Branch[]
  busy: boolean
  dirty: boolean
}>()

const emit = defineEmits<{
  (event: 'close-popover'): void
  (event: 'pin'): void
  (event: 'select-tab', tab: InspectorTab): void
  (event: 'close-inspector'): void
  (event: 'unpin'): void
  (event: 'security-change', value: SecurityLevel): void
  (event: 'template-change', value: string): void
  (event: 'role-toggle', payload: { roleId: string; on: boolean }): void
  (event: 'field-update', payload: { key: string; value: FieldValue }): void
  (event: 'open-branch-picker'): void
  (event: 'add-files', files: FileList): void
  (event: 'add-ref', payload: { branchId: string; note: string | null }): void
  (event: 'remove-ref', refId: string): void
  (event: 'set-weight', payload: { refId: string; weight: number | null }): void
  (event: 'select-entry', entry: import('@shared/domain').Entry): void
  (event: 'history-restored', entry: Entry): void
}>()
</script>

<template>
  <EditorPropertiesPopover v-if="popoverOpen" @close="emit('close-popover')" @pin="emit('pin')">
    <EntryProperties
      :security :role-ids :template-id :fields :templates :roles :active-template :branch-name :expanded="true"
      @security-change="emit('security-change', $event)" @template-change="emit('template-change', $event)"
      @role-toggle="emit('role-toggle', $event)" @field-update="emit('field-update', $event)"
      @open-branch-picker="emit('open-branch-picker')"
    />
  </EditorPropertiesPopover>

  <EditorInspector
    v-if="inspectorVisible" class="inspector" :active-tab="inspectorTab"
    @select-tab="emit('select-tab', $event)" @close="emit('close-inspector')" @unpin="emit('unpin')"
  >
    <template #properties>
      <EntryProperties
        :security :role-ids :template-id :fields :templates :roles :active-template :branch-name :expanded="true"
        @security-change="emit('security-change', $event)" @template-change="emit('template-change', $event)"
        @role-toggle="emit('role-toggle', $event)" @field-update="emit('field-update', $event)"
        @open-branch-picker="emit('open-branch-picker')"
      />
    </template>
    <template #detail>
      <EntryHistoryPanel
        v-if="inspectorTab === 'history'" :active="true" :entry-id :dirty :templates
        @restored="emit('history-restored', $event)"
      />
      <DetailPane
        v-else :section="inspectorTab === 'attachments' ? 'attachments' : 'references'" :entry-id :primary-branch-id
        :attachments :refs :side-entries :side-have-locked :visible-only :branches :busy @add-files="emit('add-files', $event)"
        @add-ref="emit('add-ref', $event)" @remove-ref="emit('remove-ref', $event)"
        @set-weight="emit('set-weight', $event)" @select-entry="emit('select-entry', $event)"
      />
    </template>
  </EditorInspector>
</template>

<style scoped>
.inspector { position: absolute; right: 0; top: 0; bottom: 0; }
</style>
