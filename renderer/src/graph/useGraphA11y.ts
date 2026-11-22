import { ref } from 'vue'
import type { GraphSelection } from './types'

export function useGraphA11y<T extends { id: string }>() {
  const activeIndex = ref(0)

  function sync(points: T[], selection: GraphSelection): void {
    if (selection?.kind === 'node') {
      const index = points.findIndex(point => point.id === selection.id)
      if (index >= 0) { activeIndex.value = index; return }
    }
    activeIndex.value = Math.min(activeIndex.value, Math.max(0, points.length - 1))
  }

  function keydown(event: KeyboardEvent, points: T[], select: (id: string) => void, open: (point: T) => void): void {
    if (!points.length) return
    if (event.key === 'Home') activeIndex.value = 0
    else if (event.key === 'End') activeIndex.value = points.length - 1
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') activeIndex.value = (activeIndex.value + 1) % points.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') activeIndex.value = (activeIndex.value - 1 + points.length) % points.length
    else if (event.key === 'Enter') { open(points[activeIndex.value]!); event.preventDefault(); return }
    else return
    select(points[activeIndex.value]!.id); event.preventDefault()
  }

  return { activeIndex, sync, keydown }
}
