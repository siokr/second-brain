/**
 * 浮动层（下拉 / 数字组合框共用）。
 *
 * ## 为什么抽出来
 *
 * 自绘控件的弹层都要解决同样四件事：算位置（含"下方放不下就向上翻"）、
 * 点外部关闭、滚动/改变窗口大小时重新定位、卸载时清监听。
 * 三处各写一遍必漏一处——下拉能关、组合框关不掉，是最常见的形态。
 *
 * ## 为什么 `position: fixed` + 挂到 body
 *
 * 侧栏 `overflow: hidden`、弹窗 `overflow: auto`。弹层留在原地会被裁掉一半，
 * 而"挂在 body + fixed"在哪儿都不会被裁。位置由触发元素的 rect 算出。
 */
import { onBeforeUnmount, ref, type Ref } from 'vue'

export interface Popover {
  open: Ref<boolean>
  triggerEl: Ref<HTMLElement | null>
  style: Ref<Record<string, string>>
  openPopover: () => void
  closePopover: (focusBack?: boolean) => void
  toggle: () => void
  reposition: () => void
}

export interface PopoverOptions {
  /** 期望的最大高度（px）。空间不足时会自动收缩 */
  maxHeight?: number
  /** 打开后要做的事（比如把选中项滚进视野） */
  onOpened?: () => void
  align?: 'end'
  popoverEl?: Ref<HTMLElement | null>
  triggerEl?: Ref<HTMLElement | null>
  closeWhenHidden?: boolean
}

export function usePopover(options: PopoverOptions = {}): Popover {
  const maxHeight = options.maxHeight ?? 260
  const open = ref(false)
  const triggerEl = options.triggerEl ?? ref<HTMLElement | null>(null)
  const style = ref<Record<string, string>>({})
  let visibility: IntersectionObserver | null = null

  function reposition(): void {
    const el = triggerEl.value
    if (!el) return
    const rect = el.getBoundingClientRect()
    const gap = 4, margin = 8
    const viewportHeight = Math.max(1, window.innerHeight)
    const viewportWidth = Math.max(1, window.innerWidth)
    const measuredHeight = options.popoverEl?.value?.scrollHeight ?? maxHeight
    const measuredWidth = options.popoverEl?.value?.scrollWidth ?? rect.width
    const height = Math.min(maxHeight, measuredHeight, Math.max(32, viewportHeight - margin * 2))
    const width = Math.min(measuredWidth, Math.max(48, viewportWidth - margin * 2))
    const below = viewportHeight - rect.bottom - gap - margin
    const above = rect.top - gap - margin
    const flip = below < height && above > below
    const desiredTop = flip ? rect.top - gap - height : rect.bottom + gap
    const top = Math.min(Math.max(margin, desiredTop), Math.max(margin, viewportHeight - margin - height))
    const desiredLeft = options.align === 'end' ? rect.right - width : rect.left
    const left = Math.min(Math.max(margin, desiredLeft), Math.max(margin, viewportWidth - margin - width))
    style.value = {
      left: `${Math.round(left)}px`,
      top: `${Math.round(top)}px`,
      minWidth: `${Math.round(rect.width)}px`,
      maxWidth: `${Math.round(viewportWidth - margin * 2)}px`,
      maxHeight: `${Math.round(height)}px`
    }
  }

  /* 点外部关闭：用 pointerdown —— click 会在触发按钮上先关闭再被立刻打开 */
  function onDocPointerDown(event: PointerEvent): void {
    if (!open.value) return
    const target = event.target as Node
    if (triggerEl.value?.contains(target)) return
    const insidePopover = options.popoverEl
      ? options.popoverEl.value?.contains(target)
      : (target as HTMLElement)?.closest?.('[data-popover]')
    if (insidePopover) return
    closePopover(false)
  }

  function onViewportChange(): void {
    if (open.value) reposition()
  }

  function detach(): void {
    document.removeEventListener('pointerdown', onDocPointerDown)
    window.removeEventListener('resize', onViewportChange)
    window.removeEventListener('scroll', onViewportChange, true)
    visibility?.disconnect()
    visibility = null
  }

  function attach(): void {
    document.addEventListener('pointerdown', onDocPointerDown)
    window.addEventListener('resize', onViewportChange)
    /* capture=true：侧栏、编辑器内部滚动也要重新定位 */
    window.addEventListener('scroll', onViewportChange, true)
    if (!options.closeWhenHidden || !triggerEl.value) return
    const observer = new IntersectionObserver(([entry]) => {
      if (visibility === observer && entry?.intersectionRatio === 0) closePopover(false)
    })
    visibility = observer
    observer.observe(triggerEl.value)
  }

  function openPopover(): void {
    if (open.value) return
    open.value = true
    reposition()
    attach()
    requestAnimationFrame(() => {
      reposition()
      options.onOpened?.()
    })
  }

  function closePopover(focusBack = true): void {
    if (!open.value) return
    open.value = false
    detach()
    if (focusBack) triggerEl.value?.focus()
  }

  function toggle(): void {
    if (open.value) closePopover()
    else openPopover()
  }

  onBeforeUnmount(detach)

  return { open, triggerEl, style, openPopover, closePopover, toggle, reposition }
}
