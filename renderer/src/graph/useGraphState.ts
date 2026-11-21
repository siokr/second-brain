import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { GraphScopeKey } from '@shared/graph-ipc'
import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphSelection, GraphUiPreferences } from './types'
import { readJson, writeJson } from '../lib/storage'

const STORAGE_KEY = 'second-brain:graph-ui:v1'
const defaults: GraphUiPreferences = {
  scope: 'current', query: '', hops: 0, showParentEdges: true,
  showReferenceEdges: true, nodeSize: 'normal', theme: 'role'
  , rendererPreference: 'auto', camera: { x: 0, y: 0, k: 1 }, appearance: 'dark'
}

function readPreferences(): GraphUiPreferences {
  const raw = readJson(STORAGE_KEY, (value) => value && typeof value === 'object' ? value as Partial<GraphUiPreferences> : null) ?? {}
  const camera = raw.camera && Number.isFinite(raw.camera.x) && Number.isFinite(raw.camera.y) && Number.isFinite(raw.camera.k)
    ? { x: raw.camera.x, y: raw.camera.y, k: Math.max(.25, Math.min(4, raw.camera.k)) } : defaults.camera
  return { ...defaults, ...raw, camera, query: '', hops: raw.hops === 1 || raw.hops === 2 ? raw.hops : 0 }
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
  const temporaryExpanded = ref(new Set<string>())
  const pinnedExpanded = ref(new Set<string>())
  let request = 0
  const pinRequests = new Map<string, number>()
  let debounce: ReturnType<typeof setTimeout> | undefined

  const scopeKey = computed<GraphScopeKey>(() => ui.value.scope === 'current' && activeRoleId.value
    ? `role:${activeRoleId.value}` : 'all')

  async function load(): Promise<void> {
    const serial = ++request
    loading.value = true
    error.value = ''
    try {
      const result = await window.bridge.graphQuery({
        scopeKey: scopeKey.value, showParentEdges: ui.value.showParentEdges,
        showReferenceEdges: ui.value.showReferenceEdges, query: ui.value.query,
        focusNodeId: selection.value?.kind === 'node' && ui.value.hops > 0 ? selection.value.id : null,
        hops: ui.value.hops, expandedBranchIds: [...temporaryExpanded.value]
      })
      if (serial !== request) return
      if (!result.ok) { error.value = `${result.message} ${result.hint}`; return }
      nodes.value = result.graph.nodes
      edges.value = result.graph.edges
      counts.value = result.graph.counts
      pinnedExpanded.value = new Set(result.pinnedBranchIds)
      positions.value = new Map()
      if (selection.value?.kind === 'node') {
        const fresh = nodes.value.find((node) => node.id === selection.value?.id)
        if (!fresh) selection.value = null
      } else if (selection.value?.kind === 'edge' && !edges.value.some((edge) => edge.id === selection.value?.id)) selection.value = null
    } catch {
      if (serial === request) error.value = '关系图暂时无法刷新，请重试。'
    } finally {
      if (serial === request) loading.value = false
    }
  }

  function scheduleLoad(): void {
    clearTimeout(debounce)
    debounce = setTimeout(() => void load(), 120)
  }
  async function setPinned(branchId: string, pinned: boolean): Promise<void> {
    const scope = scopeKey.value, token = `${scope}\u0000${branchId}`
    const serial = (pinRequests.get(token) ?? 0) + 1
    pinRequests.set(token, serial)
    error.value = ''
    try {
      const result = await window.bridge.graphSetExpanded({ scopeKey: scope, branchId, pinned })
      if (serial !== pinRequests.get(token) || scope !== scopeKey.value) return
      if (!result.ok) { error.value = '固定展开设置失败，请重试。'; return }
      await load()
    } catch {
      if (serial === pinRequests.get(token) && scope === scopeKey.value) error.value = '固定展开设置失败，请重试。'
    }
  }
  function setTemporary(branchId: string, expanded: boolean): void {
    const next = new Set(temporaryExpanded.value)
    if (expanded) next.add(branchId); else next.delete(branchId)
    temporaryExpanded.value = next; scheduleLoad()
  }
  function persistUi(): void {
    const { query: _query, ...persistent } = ui.value
    writeJson(STORAGE_KEY, persistent)
  }

  watch([scopeKey, () => ui.value.showParentEdges, () => ui.value.showReferenceEdges], scheduleLoad, { immediate: true })
  watch(() => ui.value.query, scheduleLoad)
  watch(() => ui.value.hops, scheduleLoad)
  watch(ui, persistUi, { deep: true })
  watch(selection, () => { if (ui.value.hops > 0) scheduleLoad() })
  onBeforeUnmount(() => { request += 1; pinRequests.clear(); clearTimeout(debounce) })
  return { ui, nodes, edges, positions, counts, loading, error, selection, scopeKey, temporaryExpanded, pinnedExpanded, load, setPinned, setTemporary }
}
