import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { GraphScopeKey } from '@shared/graph-ipc'
import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphSelection, GraphUiPreferences } from './types'

const STORAGE_KEY = 'second-brain:graph-ui:v1'
const defaults: GraphUiPreferences = {
  scope: 'current', query: '', hops: 0, showParentEdges: true,
  showReferenceEdges: true, nodeSize: 'normal', theme: 'role'
}

function readPreferences(): GraphUiPreferences {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<GraphUiPreferences>
    return { ...defaults, ...raw, query: '', hops: raw.hops === 1 || raw.hops === 2 ? raw.hops : 0 }
  } catch { return { ...defaults } }
}

export function useGraphState(activeRoleId: Ref<string>) {
  const ui = ref<GraphUiPreferences>(readPreferences())
  const nodes = ref<SemanticGraphNodeView[]>([])
  const edges = ref<SemanticGraphEdgeView[]>([])
  const positions = ref(new Map<string, { x: number; y: number; fixed: boolean }>())
  const counts = ref({ roles: 0, branches: 0, entries: 0, references: 0, lockedEntries: 0, skippedDeletedReferences: 0 })
  const loading = ref(false)
  const error = ref('')
  const selection = ref<GraphSelection>(null)
  let request = 0
  let debounce: ReturnType<typeof setTimeout> | undefined

  const scopeKey = computed<GraphScopeKey>(() => ui.value.scope === 'current' && activeRoleId.value
    ? `role:${activeRoleId.value}` : 'all')

  async function load(): Promise<void> {
    const serial = ++request
    loading.value = true
    error.value = ''
    const result = await window.bridge.graphQuery({
      scopeKey: scopeKey.value, showParentEdges: ui.value.showParentEdges,
      showReferenceEdges: ui.value.showReferenceEdges, query: ui.value.query,
      focusNodeId: selection.value?.kind === 'node' && ui.value.hops > 0 ? selection.value.value.id : null,
      hops: ui.value.hops
    })
    if (serial !== request) return
    loading.value = false
    if (!result.ok) { error.value = `${result.message} ${result.hint}`; nodes.value = []; edges.value = []; return }
    nodes.value = result.graph.nodes
    edges.value = result.graph.edges
    counts.value = result.graph.counts
    positions.value = new Map(result.positions.map((item) => [item.nodeId, { x: item.x, y: item.y, fixed: item.fixed }]))
    if (selection.value?.kind === 'node') {
      const fresh = nodes.value.find((node) => node.id === selection.value?.value.id)
      if (fresh) selection.value = { kind: 'node', value: fresh }
    }
  }

  function scheduleLoad(): void {
    clearTimeout(debounce)
    debounce = setTimeout(() => void load(), 120)
  }
  async function setExpanded(branchId: string, pinned: boolean): Promise<void> {
    const result = await window.bridge.graphSetExpanded({ scopeKey: scopeKey.value, branchId, pinned })
    if (!result.ok) { error.value = result.message; return }
    await load()
  }
  async function savePosition(nodeId: string, x: number, y: number, fixed: boolean): Promise<void> {
    const result = await window.bridge.graphSavePosition({ scopeKey: scopeKey.value, layoutKey: 'force-3d', nodeId, x, y, z: 0, fixed })
    if (!result.ok) error.value = result.message
  }
  function persistUi(): void {
    const { query: _query, ...persistent } = ui.value
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persistent))
  }

  watch([scopeKey, () => ui.value.showParentEdges, () => ui.value.showReferenceEdges], scheduleLoad, { immediate: true })
  watch(() => ui.value.query, scheduleLoad)
  watch(() => ui.value.hops, scheduleLoad)
  watch(ui, persistUi, { deep: true })
  watch(selection, () => { if (ui.value.hops > 0) scheduleLoad() })
  onBeforeUnmount(() => { request += 1; clearTimeout(debounce) })
  return { ui, nodes, edges, positions, counts, loading, error, selection, scopeKey, load, setExpanded, savePosition }
}
