import { computed, onBeforeUnmount, ref, type Ref } from 'vue'

export type GraphSessionPoint = { x: number; y: number; z: number }
export function clearMissingSessionNodes(store:Map<string,GraphSessionPoint>,scope:string,layout:string,nodeIds:Iterable<string>):Map<string,GraphSessionPoint> { const keep=new Set(nodeIds),next=new Map(store),prefix=`${scope}\u0000${layout}\u0000`; for(const key of next.keys())if(key.startsWith(prefix)&&!keep.has(key.slice(prefix.length)))next.delete(key); return next }

export function useGraphSessionPositions(scopeKey: Ref<string>, layoutKey = 'force-3d') {
  const store = ref(new Map<string, GraphSessionPoint>())
  const prefix = (): string => `${scopeKey.value}\u0000${layoutKey}\u0000`
  const token = (nodeId: string): string => `${prefix()}${nodeId}`
  const positions = computed(() => {
    const result = new Map<string, GraphSessionPoint>(), current = prefix()
    for (const [key, point] of store.value) if (key.startsWith(current)) result.set(key.slice(current.length), point)
    return result
  })
  function remember(nodeId: string, point: GraphSessionPoint): void {
    const next = new Map(store.value); next.set(token(nodeId), { ...point }); store.value = next
  }
  function has(nodeId: string): boolean { return store.value.has(token(nodeId)) }
  function get(nodeId: string): GraphSessionPoint | undefined { return store.value.get(token(nodeId)) }
  function resetLayout(): void {
    const next = new Map(store.value), current = prefix()
    for (const key of next.keys()) if (key.startsWith(current)) next.delete(key)
    store.value = next
  }
  function clearMissingNodes(scope: string, nodeIds: Iterable<string>, layout = layoutKey): void {
    store.value = clearMissingSessionNodes(store.value,scope,layout,nodeIds)
  }
  onBeforeUnmount(() => { store.value = new Map() })
  return { positions, remember, has, get, resetLayout, clearMissingNodes }
}
