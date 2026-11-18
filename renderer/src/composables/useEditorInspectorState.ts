import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { readBool, writeBool } from '../lib/storage'
import type { InspectorTab } from '../components/EditorInspector.vue'

const PINNED_KEY = 'second-brain:properties-pinned'
const NARROW_WIDTH = 900

/** App 的检查器状态机；只抽离响应式细节，业务唯一所有者仍是 App。 */
export function useEditorInspectorState(activeTabId: Ref<string | null>, editingEntryId: Ref<string | null>) {
  const inspectorOpen = ref(false)
  const inspectorTab = ref<InspectorTab>('properties')
  const propertiesPinned = ref(readBool(PINNED_KEY, false))
  const propertiesPopoverOpen = ref(false)
  const narrowViewport = ref(window.innerWidth <= NARROW_WIDTH)
  const inspectorVisible = computed(() => inspectorOpen.value && !narrowViewport.value)

  watch(activeTabId, (next, previous) => {
    if (next === null) propertiesPopoverOpen.value = true
    else if (previous === null && editingEntryId.value !== null) propertiesPopoverOpen.value = false
  }, { immediate: true })

  function toggleInspector(): void {
    inspectorTab.value = 'references'
    inspectorOpen.value = !inspectorOpen.value
    propertiesPopoverOpen.value = false
  }

  function openProperties(): void {
    if (propertiesPinned.value && !narrowViewport.value) {
      inspectorTab.value = 'properties'
      inspectorOpen.value = true
      propertiesPopoverOpen.value = false
    } else {
      propertiesPopoverOpen.value = !propertiesPopoverOpen.value
    }
  }

  function pinProperties(): void {
    propertiesPinned.value = true
    writeBool(PINNED_KEY, true)
    propertiesPopoverOpen.value = false
    inspectorTab.value = 'properties'
    inspectorOpen.value = true
  }

  function unpinProperties(): void {
    propertiesPinned.value = false
    writeBool(PINNED_KEY, false)
    inspectorOpen.value = false
    propertiesPopoverOpen.value = true
  }

  function onResize(): void {
    narrowViewport.value = window.innerWidth <= NARROW_WIDTH
    if (!narrowViewport.value && propertiesPinned.value && inspectorOpen.value) propertiesPopoverOpen.value = false
  }

  onMounted(() => window.addEventListener('resize', onResize))
  onBeforeUnmount(() => window.removeEventListener('resize', onResize))

  return {
    inspectorOpen, inspectorTab, propertiesPopoverOpen, inspectorVisible,
    toggleInspector, openProperties, pinProperties, unpinProperties
  }
}
