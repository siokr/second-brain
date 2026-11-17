import type { Ref } from 'vue'
import type { FieldValue, SecurityLevel, Template } from '@shared/domain'
import type { TabContent } from './useEditorTabs'
import { prefillDates } from '../lib/fields'

interface DraftPropertiesDeps {
  draft: Pick<TabContent, 'security' | 'roleIds'>
  draftTemplateId: Ref<string>
  draftFields: Ref<Record<string, FieldValue>>
  editingEntryId: Ref<string | null>
  activeTemplate: Readonly<Ref<Template | null>>
  ensureDraftTab: () => void
}

export function useDraftProperties({
  draft, draftTemplateId, draftFields, editingEntryId, activeTemplate, ensureDraftTab
}: DraftPropertiesDeps) {
  function onSecurityChange(security: SecurityLevel): void {
    if (draft.security === security) return
    ensureDraftTab()
    draft.security = security
  }

  function onTemplateChange(value: string): void {
    if (draftTemplateId.value === value) return
    ensureDraftTab()
    draftTemplateId.value = value
    const next: Record<string, FieldValue> = {}
    for (const field of activeTemplate.value?.fields ?? []) {
      if (field.key in draftFields.value) next[field.key] = draftFields.value[field.key] ?? null
    }
    // 新条目的 date 字段默认今天。已有条目保留记录日期。
    draftFields.value = editingEntryId.value === null ? prefillDates(activeTemplate.value, next) : next
  }

  function onRoleToggle({ roleId, on }: { roleId: string; on: boolean }): void {
    ensureDraftTab()
    draft.roleIds = on ? [...draft.roleIds, roleId] : draft.roleIds.filter(id => id !== roleId)
  }

  function onFieldUpdate({ key, value }: { key: string; value: FieldValue }): void {
    ensureDraftTab()
    draftFields.value = { ...draftFields.value, [key]: value }
  }

  return { onSecurityChange, onTemplateChange, onRoleToggle, onFieldUpdate }
}
