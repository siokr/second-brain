<script setup lang="ts">
/**
 * 编辑框内的正文。
 *
 * 图片不再藏在下面的缩略图条里：它直接显示在正文中原来的位置，
 * 选中后四角四边共八个把手可以像 Windows 窗口那样自由拖拽缩放。
 * 正文仍以 Markdown 为唯一真源——只把 `{width=N%}` 写回草稿，渲染见 lib/markdown.ts。
 * 没有图片时与以前的单 textarea 完全一样。
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { attachmentCacheVersion, imageFilesFrom } from '../lib/clipboard-images'
import { clampImageWidth, setMarkdownImageWidth, splitBodyBlocks, type EditableImageBlock } from '../lib/markdown-images'
import { useEditorFileDrop } from '../composables/useEditorFileDrop'

type HandleKey = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'
const HANDLES: HandleKey[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

const props = defineProps<{
  bodyMd: string
  resolveAttachment?: (sha256: string) => string | null
  placeholder?: string
  ariaDescribedby?: string
}>()
const emit = defineEmits<{
  (event: 'body-change', value: string): void
  (event: 'paste-images', payload: { files: File[]; at: number }): void
  (event: 'drop-files', files: File[]): void
}>()

const blocks = computed(() => splitBodyBlocks(props.bodyMd))
const single = computed(() => blocks.value.length === 1 && blocks.value[0]!.kind === 'text')
const textareas = new Map<number, HTMLTextAreaElement>()
const focusedIndex = ref(0)
const selectedKey = ref<string | null>(null)
const resizingKey = ref<string | null>(null)
const liveWidths = ref<Record<string, number>>({})

function setTextarea(index: number, element: unknown): void {
  if (element instanceof HTMLTextAreaElement) textareas.set(index, element)
  else textareas.delete(index)
}
function imageSource(sha256: string): string | null {
  void attachmentCacheVersion.value
  return props.resolveAttachment?.(sha256) ?? null
}
function onText(index: number, event: Event): void {
  const block = blocks.value[index]
  if (!block || block.kind !== 'text') return
  emit('body-change', props.bodyMd.slice(0, block.start) + (event.target as HTMLTextAreaElement).value + props.bodyMd.slice(block.end))
}
function insertionPoint(): number {
  const block = blocks.value[focusedIndex.value]
  const textarea = textareas.get(focusedIndex.value)
  if (block && block.kind === 'text' && textarea) return block.start + (textarea.selectionStart ?? 0)
  return props.bodyMd.length
}
function onPaste(event: ClipboardEvent): void {
  const images = imageFilesFrom(event.clipboardData)
  if (!images.length) return
  event.preventDefault()
  emit('paste-images', { files: images, at: insertionPoint() })
}
const { dragActive, onDragEnter, onDragOver, onDragLeave, onDrop } = useEditorFileDrop({
  insertionPoint,
  insertImages: payload => emit('paste-images', payload),
  attachFiles: files => emit('drop-files', files)
})

function displayWidth(block: EditableImageBlock): number | null {
  return liveWidths.value[block.key] ?? block.width
}
function imageStyle(block: EditableImageBlock): Record<string, string> {
  const width = displayWidth(block)
  return width ? { width: `${width}%` } : {}
}

interface ResizeSession { key: string; handle: HandleKey; startX: number; startY: number; startWidth: number; aspect: number; container: number }
let session: ResizeSession | null = null

function detachResizeListeners(): void {
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  window.removeEventListener('pointercancel', onResizeEnd)
}
function startResize(event: PointerEvent, block: EditableImageBlock, handle: HandleKey): void {
  const figure = (event.currentTarget as HTMLElement).closest('.body-image') as HTMLElement | null
  if (!figure) return
  const rect = figure.getBoundingClientRect()
  const image = figure.querySelector('img')
  const aspect = image && image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : 1
  const container = Math.max(1, figure.parentElement?.clientWidth ?? rect.width)
  session = { key: block.key, handle, startX: event.clientX, startY: event.clientY, startWidth: rect.width, aspect, container }
  resizingKey.value = block.key
  selectedKey.value = block.key
  liveWidths.value = { ...liveWidths.value, [block.key]: clampImageWidth(rect.width / container * 100) }
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeEnd)
  window.addEventListener('pointercancel', onResizeEnd)
}
/** 边：只改一个方向；角：取水平/垂直哪边拖得多。宽高比保持不变 */
function resizeTargetWidth(state: ResizeSession, dx: number, dy: number): number {
  const horizontal = state.handle.includes('e') ? dx : state.handle.includes('w') ? -dx : 0
  const vertical = state.handle.includes('s') ? dy : state.handle.includes('n') ? -dy : 0
  if (state.handle === 'e' || state.handle === 'w') return state.startWidth + horizontal
  if (state.handle === 'n' || state.handle === 's') return state.startWidth + vertical * state.aspect
  const fromHorizontal = state.startWidth + horizontal
  const fromVertical = state.startWidth + vertical * state.aspect
  return Math.abs(fromHorizontal - state.startWidth) >= Math.abs(fromVertical - state.startWidth) ? fromHorizontal : fromVertical
}
function onResizeMove(event: PointerEvent): void {
  if (!session) return
  const width = resizeTargetWidth(session, event.clientX - session.startX, event.clientY - session.startY)
  liveWidths.value = { ...liveWidths.value, [session.key]: clampImageWidth(width / session.container * 100) }
}
function onResizeEnd(): void {
  if (!session) return
  const { key } = session
  session = null
  detachResizeListeners()
  resizingKey.value = null
  const percent = liveWidths.value[key]
  if (percent === undefined) return
  emit('body-change', setMarkdownImageWidth(props.bodyMd, key, percent))
  const next = { ...liveWidths.value }
  delete next[key]
  liveWidths.value = next
}
function nudge(block: EditableImageBlock, delta: number): void {
  const current = displayWidth(block) ?? 100
  emit('body-change', setMarkdownImageWidth(props.bodyMd, block.key, clampImageWidth(current + delta)))
}

onBeforeUnmount(() => { if (session) { session = null; detachResizeListeners() } })
</script>

<template>
  <div class="edit-workspace" :class="{ 'drag-active': dragActive, single }" data-test="editor-drop-zone"
    @dragenter="onDragEnter" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <div class="inline-body" data-test="editor-inline-body" :data-body-md="bodyMd">
      <template v-for="(block, index) in blocks" :key="block.kind === 'image' ? block.key : block.key">
        <textarea
          v-if="block.kind === 'text'"
          :ref="(element) => setTextarea(index, element)"
          class="body-input bare"
          :value="block.text"
          :placeholder="index === 0 ? placeholder : ''"
          :aria-describedby="ariaDescribedby"
          spellcheck="false"
          @input="onText(index, $event)"
          @paste="onPaste"
          @focus="focusedIndex = index"
        />
        <figure
          v-else
          class="body-image"
          :class="{ selected: selectedKey === block.key || resizingKey === block.key }"
          :data-image-key="block.key"
          :data-image-width="block.width ?? ''"
          :style="imageStyle(block)"
          @pointerdown="selectedKey = block.key"
        >
          <img v-if="imageSource(block.sha256)" :src="imageSource(block.sha256)!" :alt="block.alt" draggable="false" />
          <span v-else class="image-unavailable">图片读取中</span>
          <button
            v-for="handle in HANDLES"
            :key="handle"
            type="button"
            class="img-handle"
            :class="`h-${handle}`"
            :data-handle="handle"
            :aria-label="`调整图片宽度（${handle}）`"
            :aria-valuenow="displayWidth(block) ?? 100"
            aria-valuemin="10"
            aria-valuemax="100"
            @pointerdown.stop.prevent="startResize($event, block, handle)"
            @keydown.left.prevent="nudge(block, -5)"
            @keydown.right.prevent="nudge(block, 5)"
          />
        </figure>
      </template>
    </div>
    <p id="editor-drop-hint" class="drop-hint">可拖入图片插入正文，其他文件将作为附件</p>
    <div v-if="dragActive" class="drop-feedback" role="status" aria-live="polite">松开以导入文件</div>
  </div>
</template>

<style scoped>
.edit-workspace { flex:1;min-height:120px;display:flex;flex-direction:column;gap:8px;overflow:hidden }
.edit-workspace.drag-active { position:relative;outline:2px solid var(--accent);outline-offset:-2px;background:var(--accent-faint) }
.inline-body { flex:1;min-height:0;display:flex;flex-direction:column;gap:6px;overflow:auto }
/* 文本块与图片块共用这一块「纸面」底色与边框：以前 textarea 带全局的 --ctl-box 底色、图片块透明，
   看起来像两种材质拼在一起。现在整块 inline-body 是一张纸，textarea 用 bare 变成透明。 */
.inline-body { flex:1;min-height:0;display:flex;flex-direction:column;gap:6px;overflow:auto;background:var(--ctl-box);border:1px solid var(--ctl-line);border-radius:var(--ctl-radius) }
.inline-body:focus-within { border-color:var(--ctl-line-focus) }
.body-input { flex:1;min-height:90px;width:100%;resize:none;padding:10px 12px;color:var(--text);font-family:var(--font-mono);font-size:calc(var(--fs-md) * var(--editor-zoom, 1));line-height:1.7;outline:none;user-select:text }
/* 有图片时文本块按内容高度长：不然一个 flex:1 的 textarea 会把图片挤出视野 */
.inline-body:has(.body-image) .body-input { flex:none;min-height:44px;field-sizing:content;overflow:hidden }
.drop-hint { margin:-4px 2px 0;color:var(--dim);font-size:var(--fs-xs) }
.drop-feedback { position:absolute;z-index:3;inset:8px;display:grid;place-items:center;border:1px dashed var(--accent);border-radius:var(--ctl-radius);background:color-mix(in srgb,var(--panel) 88%,transparent);color:var(--accent);font-size:var(--fs-sm);pointer-events:none }
.body-image { position:relative;display:block;align-self:flex-start;max-width:calc(100% - 24px);margin:2px 12px;border:1px solid transparent;border-radius:4px }
.body-image.selected { border-color:var(--accent) }
.body-image img { display:block;width:100%;height:auto;max-width:100%;user-select:none }
.image-unavailable { display:grid;place-items:center;min-height:48px;color:var(--dim) }
.img-handle { position:absolute;width:10px;height:10px;padding:0;border:1px solid var(--accent);border-radius:2px;background:var(--panel);opacity:0;transition:opacity .12s }
.body-image:hover .img-handle,.body-image.selected .img-handle,.img-handle:focus-visible { opacity:1 }
.h-n { top:-5px;left:50%;transform:translateX(-50%);cursor:ns-resize }
.h-s { bottom:-5px;left:50%;transform:translateX(-50%);cursor:ns-resize }
.h-e { right:-5px;top:50%;transform:translateY(-50%);cursor:ew-resize }
.h-w { left:-5px;top:50%;transform:translateY(-50%);cursor:ew-resize }
.h-nw { left:-5px;top:-5px;cursor:nwse-resize }
.h-ne { right:-5px;top:-5px;cursor:nesw-resize }
.h-sw { left:-5px;bottom:-5px;cursor:nesw-resize }
.h-se { right:-5px;bottom:-5px;cursor:nwse-resize }
</style>
