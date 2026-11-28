import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { GraphScopeKey } from '@shared/graph-ipc'
import type { SemanticGraphEdgeView, SemanticGraphNodeView } from '@shared/graph-semantic'
import type { GraphSelection, GraphUiPreferences } from './types'
import { normalizeGraphVisuals } from './graphVisuals'
import { readJson, writeJson } from '../lib/storage'

const STORAGE_KEY = 'second-brain:graph-ui:v1'
const defaults: GraphUiPreferences = {
  scope: 'current', query: '', hops: 0, showParentEdges: true,
  showReferenceEdges: true, nodeSize: 'normal', theme: 'role'
  , nodeStyle: 'constellation', contrast: 'balanced', workbenchTab: 'details'
  , rendererPreference: 'auto', camera: { x: 0, y: 0, k: 1 }, appearance: 'dark'
  , camera3d: { yaw: 0, pitch: 0, distance: 180, targetX: 0, targetY: 0, targetZ: 0 }
  , mode: 'force'
}

function readPreferences(): GraphUiPreferences {
  const raw = readJson(STORAGE_KEY, (value) => value && typeof value === 'object' ? value as Partial<GraphUiPreferences> : null) ?? {}
  const camera = raw.camera && Number.isFinite(raw.camera.x) && Number.isFinite(raw.camera.y) && Number.isFinite(raw.camera.k)
    ? { x: raw.camera.x, y: raw.camera.y, k: Math.max(.25, Math.min(4, raw.camera.k)) } : defaults.camera
  const camera3d = raw.camera3d && [raw.camera3d.yaw, raw.camera3d.pitch, raw.camera3d.distance, raw.camera3d.targetX, raw.camera3d.targetY, raw.camera3d.targetZ].every(Number.isFinite)
    ? { ...raw.camera3d, pitch: Math.max(-1.45, Math.min(1.45, raw.camera3d.pitch)), distance: Math.max(30, Math.min(900, raw.camera3d.distance)) }
    : { ...defaults.camera3d }
  const visuals = normalizeGraphVisuals(raw)
  return {
    ...defaults,
    ...raw,
    ...visuals,
    scope: raw.scope === 'all' ? 'all' : 'current',
    theme: raw.theme === 'kind' ? 'kind' : 'role',
    rendererPreference: raw.rendererPreference === '2d' || raw.rendererPreference === '3d' ? raw.rendererPreference : 'auto',
    appearance: raw.appearance === 'paper' ? 'paper' : 'dark',
    mode: raw.mode === 'tree-vertical' || raw.mode === 'tree-horizontal' || raw.mode === 'radial' || raw.mode === 'mind-map' ? raw.mode : 'force',
    workbenchTab: raw.workbenchTab === 'settings' ? 'settings' : 'details',
    camera,
    camera3d,
    query: '',
    hops: raw.hops === 1 || raw.hops === 2 ? raw.hops : 0
  }
}

export function useGraphState(activeRoleId: Ref<string>) {
  const ui = ref<GraphUiPreferences>(readPreferences())
  const nodes = ref<SemanticGraphNodeView[]>([])
  const edges = ref<SemanticGraphEdgeView[]>([])
  const positions = ref(new Map<string, { x: number; y: number; z: number; fixed: boolean }>())
  const layoutVersion = ref(0)
  const counts = ref({ roles: 0, branches: 0, entries: 0, references: 0, lockedEntries: 0, skippedDeletedReferences: 0 })
  const loading = ref(false)
  const error = ref('')
  const selection = ref<GraphSelection>(null)
  const temporaryExpanded = ref(new Set<string>())
  const pinnedExpanded = ref(new Set<string>())
  let request = 0
  const pinRequests = new Map<string, number>()
  const positionRequests = new Map<string, number>()
  const positionQueues = new Map<string, Promise<void>>()
  let clearRequest = 0
  let mounted = true
  let debounce: ReturnType<typeof setTimeout> | undefined

  const scopeKey = computed<GraphScopeKey>(() => ui.value.scope === 'current' && activeRoleId.value
    ? `role:${activeRoleId.value}` : 'all')

  function enqueuePosition<T>(scope: GraphScopeKey, task: () => Promise<T>): Promise<T> {
    const previous = positionQueues.get(scope) ?? Promise.resolve()
    const result = previous.then(task)
    const tail = result.then(() => undefined, () => undefined)
    positionQueues.set(scope, tail)
    void tail.then(() => { if (positionQueues.get(scope) === tail) positionQueues.delete(scope) })
    return result
  }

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
      positions.value = new Map(result.positions.map(position => [position.nodeId, { ...position, fixed: true }]))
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
  async function savePosition(nodeId: string, point: { x: number; y: number; z: number } | null): Promise<boolean> {
    const scope = scopeKey.value, token = `${scope}\u0000${nodeId}`
    const serial = (positionRequests.get(token) ?? 0) + 1
    positionRequests.set(token, serial)
    error.value = ''
    try {
      const current = positions.value.get(nodeId)
      const value = point ?? current ?? { x: 0, y: 0, z: 0 }
      const result = await enqueuePosition(scope, () => {
        if (mounted && scope === scopeKey.value) error.value = ''
        return window.bridge.graphSavePosition({ scopeKey: scope, layoutKey: 'force-3d', nodeId, ...value, fixed: point !== null })
      })
      if (!mounted || serial !== positionRequests.get(token) || scope !== scopeKey.value) return false
      if (!result.ok) { error.value = '位置未保存，请重试。'; return false }
      const next = new Map(positions.value)
      if (point) next.set(nodeId, { ...point, fixed: true }); else next.delete(nodeId)
      positions.value = next
      return true
    } catch { if (mounted && serial === positionRequests.get(token) && scope === scopeKey.value) error.value = '位置未保存，请重试。'; return false }
  }
  async function relayout(): Promise<void> { await load(); layoutVersion.value += 1 }
  async function clearPositions(): Promise<boolean> {
    const scope = scopeKey.value, serial = ++clearRequest
    error.value = ''
    try {
      const result = await enqueuePosition(scope, () => {
        if (mounted && scope === scopeKey.value) error.value = ''
        return window.bridge.graphClearPositions({ scopeKey: scope })
      })
      if (!mounted || serial !== clearRequest || scope !== scopeKey.value) return false
      if (!result.ok) { error.value = '清除固定位置失败，请重试。'; return false }
      positions.value = new Map(); layoutVersion.value += 1; return true
    } catch { if (mounted && serial === clearRequest && scope === scopeKey.value) error.value = '清除固定位置失败，请重试。'; return false }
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
  onBeforeUnmount(() => { mounted = false; request += 1; clearRequest += 1; pinRequests.clear(); positionRequests.clear(); clearTimeout(debounce) })
  return { ui, nodes, edges, positions, layoutVersion, counts, loading, error, selection, scopeKey, temporaryExpanded, pinnedExpanded, load, setPinned, setTemporary, savePosition, relayout, clearPositions }
}
