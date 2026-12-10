import { computed, onBeforeUnmount, onMounted, ref, type Ref } from 'vue'
import { readNumber, writeNumber } from '../lib/storage'

export interface PanelWidthSpec {
  key: string
  defaultWidth: number
  min: number
  max: number
  narrowAt: number
}

export const PANEL_WIDTHS = {
  memory: { key: 'second-brain:panel-width:memory', defaultWidth: 320, min: 240, max: 480, narrowAt: 720 },
  auxiliary: { key: 'second-brain:panel-width:auxiliary', defaultWidth: 280, min: 240, max: 420, narrowAt: 720 },
  inspector: { key: 'second-brain:panel-width:inspector', defaultWidth: 280, min: 220, max: 420, narrowAt: 900 },
  graph: { key: 'second-brain:panel-width:graph', defaultWidth: 300, min: 200, max: 420, narrowAt: 960 }
} as const satisfies Record<string, PanelWidthSpec>

/** Persistent width state shared by every horizontal workspace boundary. */
export function usePanelWidth(spec: Ref<PanelWidthSpec> | PanelWidthSpec) {
  const currentSpec = (): PanelWidthSpec => 'value' in spec ? spec.value : spec
  const width = ref(readNumber(currentSpec().key, currentSpec().defaultWidth, currentSpec().min, currentSpec().max))
  const viewportWidth = ref(window.innerWidth)

  function syncSpec(): void {
    const next = currentSpec()
    width.value = readNumber(next.key, next.defaultWidth, next.min, next.max)
  }

  function setWidth(value: number): void {
    const next = currentSpec()
    width.value = Math.min(next.max, Math.max(next.min, Math.round(value)))
  }

  function commit(value = width.value): void {
    setWidth(value)
    writeNumber(currentSpec().key, width.value)
  }

  function reset(): void {
    width.value = currentSpec().defaultWidth
    commit()
  }

  function onResize(): void { viewportWidth.value = window.innerWidth }
  onMounted(() => window.addEventListener('resize', onResize))
  onBeforeUnmount(() => window.removeEventListener('resize', onResize))

  return {
    width,
    narrow: computed(() => viewportWidth.value <= currentSpec().narrowAt),
    setWidth,
    commit,
    reset,
    syncSpec
  }
}
