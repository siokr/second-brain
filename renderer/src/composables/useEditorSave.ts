import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, watch, type Ref } from 'vue'
import type { EditorTab } from './useEditorTabs'

export interface SaveFeedback {
  message: string
  failed: boolean
}

interface SaveRequest {
  feedback?: SaveFeedback
  timer?: ReturnType<typeof setTimeout>
}

export function useEditorSave(
  save: (tab: EditorTab) => Promise<void>,
  canSave: Readonly<Ref<boolean>>,
  busy: Readonly<Ref<boolean>>,
  tabs: Ref<EditorTab[]>,
  activeTabId: Ref<string | null>,
  ensureTab: () => EditorTab
) {
  const saving = ref(false)
  const requests = shallowReactive(new Map<string, SaveRequest>())
  const activeRequest = computed(() => requests.get(activeTabId.value ?? ''))
  const saveFeedback = computed(() => activeRequest.value?.feedback ?? null)
  const savingHere = computed(() => Boolean(activeRequest.value && !activeRequest.value.feedback))

  watch(tabs, (openTabs) => {
    const openIds = new Set(openTabs.map((tab) => tab.id))
    for (const [tabId, request] of requests) {
      if (openIds.has(tabId)) continue
      clearTimeout(request.timer)
      requests.delete(tabId)
    }
  }, { flush: 'sync' })

  async function saveWithFeedback(): Promise<boolean> {
    if (!canSave.value || busy.value || saving.value) return false
    const tab = ensureTab()
    const tabId = tab.id
    const request: SaveRequest = {}
    clearTimeout(requests.get(tabId)?.timer)
    requests.set(tabId, request)
    saving.value = true
    try {
      const feedback = await save(tab).then<SaveFeedback, SaveFeedback>(
        () => ({ message: '已保存', failed: false }),
        (error: unknown) => ({ message: error instanceof Error ? error.message : String(error), failed: true })
      )
      if (requests.get(tabId) !== request) return false
      const completed: SaveRequest = { feedback }
      if (!feedback.failed) {
        completed.timer = setTimeout(() => {
          if (requests.get(tabId) === completed) requests.delete(tabId)
        }, 2000)
      }
      requests.set(tabId, completed)
      return !feedback.failed
    } finally {
      saving.value = false
    }
  }
  function onSaveKey(event: KeyboardEvent): void {
    if (event.isComposing || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return
    event.preventDefault()
    if (!event.repeat) void saveWithFeedback()
  }
  onMounted(() => window.addEventListener('keydown', onSaveKey))
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onSaveKey)
    for (const request of requests.values()) clearTimeout(request.timer)
    requests.clear()
  })
  return { saveFeedback, saveWithFeedback, saving, savingHere }
}
