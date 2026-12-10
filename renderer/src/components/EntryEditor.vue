<script setup lang="ts">
/** 条目编辑器及其属性、预览和附件检查器入口。 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { type SecurityLevel } from '@shared/domain'
import { renderMarkdown } from '../lib/markdown'
import { collectEditableImages, IMAGE_WIDTHS, setMarkdownImageWidth, type ImageWidth } from '../lib/markdown-images'
import { attachmentCacheVersion, imageFilesFrom } from '../lib/clipboard-images'
import { useEditorZoom } from '../composables/useEditorZoom'
import { useEditorFileDrop } from '../composables/useEditorFileDrop'
import type { SaveFeedback } from '../composables/useEditorSave'
import NavIcon from './NavIcon.vue'

const props = defineProps<{
  title: string
  bodyMd: string
  security: SecurityLevel
  canSave: boolean
  busy: boolean
  saving: boolean
  editing: boolean
  branchName: string
  dirty: boolean
  saveFeedback: SaveFeedback | null
  /** 有选中条目时才允许开 inspector（没条目就没有附件/引用可看） */
  inspectorOpen: boolean
  propertiesOpen: boolean
  tabLabelledBy?: string
  /** 把附件 sha256 换成 data URL（#12 内嵌图片）；父组件持有缓存 */
  resolveAttachment?: (sha256: string) => string | null
}>()

const emit = defineEmits<{
  (event: 'title-change', value: string): void
  (event: 'body-change', value: string): void
  (event: 'paste-images', payload: { files: File[]; at: number }): void
  (event: 'drop-files', files: File[]): void
  (event: 'save'): void
  (event: 'cancel'): void
  (event: 'delete'): void
  (event: 'open-templates'): void
  (event: 'open-branch-picker'): void
  (event: 'open-properties'): void
  (event: 'toggle-inspector'): void
}>()

const saveStatus = computed(() => {
  if (props.saveFeedback?.failed) return props.saveFeedback.message
  return props.dirty ? '未保存' : props.saveFeedback?.message
})
const preview = ref(false)
/* 编辑区缩放（#13）：只放大正文/预览，不动侧栏 */
const { percent: zoomPercent, reset: resetZoom, onWheel: onEditorWheel } = useEditorZoom()
const bodyEl = ref<HTMLTextAreaElement | null>(null)
const menuOpen = ref(false)
/*
 * 渲染时把 attachment:// 换成 data URL（#12）。
 * 解析函数由父组件注入 —— 它才知道附件缓存里有什么；这里不能自己去读盘，
 * 渲染是同步的，而读附件是异步 IPC。
 *
 * 读一次缓存版本号：缓存是普通 Map，不读这个 ref 的话，
 * 图片读进来了 computed 也不会重算，预览会一直空白。
 */
const rendered = computed(() => {
  void attachmentCacheVersion.value
  return renderMarkdown(props.bodyMd, (sha) => props.resolveAttachment?.(sha) ?? null)
})
const editableImages = computed(() => collectEditableImages(props.bodyMd))
const selectedImageKey = ref<string | null>(null)
const selectedImage = computed(() => editableImages.value.find(image => image.key === selectedImageKey.value) ?? null)

watch(editableImages, images => {
  if (selectedImageKey.value && !images.some(image => image.key === selectedImageKey.value)) selectedImageKey.value = null
})

function imageSource(sha256: string): string | null {
  void attachmentCacheVersion.value
  return props.resolveAttachment?.(sha256) ?? null
}

function setImageWidth(width: ImageWidth): void {
  if (!selectedImageKey.value) return
  emit('body-change', setMarkdownImageWidth(props.bodyMd, selectedImageKey.value, width))
}

function onTitle(event: Event): void {
  emit('title-change', (event.target as HTMLInputElement).value)
}

function onBody(event: Event): void {
  emit('body-change', (event.target as HTMLTextAreaElement).value)
}

/**
 * 粘贴图片（#12）。
 *
 * 只在剪贴板里**有图片**时拦截：否则会抢走纯文字粘贴的默认行为。
 * 图片交给父组件处理（存附件 + 回填标记），这里只负责
 * ① 阻止默认（不然浏览器会把图片塞成一段奇怪的 HTML）
 * ② 给出光标位置，让父组件能把标记插在光标处。
 */
function onPaste(event: ClipboardEvent): void {
  const images = imageFilesFrom(event.clipboardData)
  if (!images.length) return
  event.preventDefault()
  const el = bodyEl.value
  /* 光标位置；拿不到就追加到末尾 */
  const at = el?.selectionStart ?? props.bodyMd.length
  emit('paste-images', { files: images, at })
}

const { dragActive, onDragEnter, onDragOver, onDragLeave, onDrop } = useEditorFileDrop({
  insertionPoint: () => bodyEl.value?.selectionStart ?? props.bodyMd.length,
  insertImages: payload => emit('paste-images', payload),
  attachFiles: files => emit('drop-files', files)
})

function onDelete(): void {
  if (props.busy) return
  menuOpen.value = false
  emit('delete')
}

const menuWrap = ref<HTMLElement | null>(null)
const menuButton = ref<HTMLButtonElement | null>(null)
const menuItems = ref<HTMLElement[]>([])

function setMenuItem(element: unknown, index: number): void {
  if (element instanceof HTMLElement) menuItems.value[index] = element
}

async function toggleMenu(): Promise<void> {
  if (props.busy) return
  menuOpen.value = !menuOpen.value
  if (menuOpen.value) {
    await nextTick()
    menuItems.value[0]?.focus()
  }
}

function closeMenu(restoreFocus = false): void {
  if (!menuOpen.value) return
  if (restoreFocus) menuButton.value?.focus()
  menuOpen.value = false
}

function onMenuKeydown(event: KeyboardEvent): void {
  const items = menuItems.value.filter(item => item?.offsetParent)
  const current = items.indexOf(document.activeElement as HTMLElement)
  if (event.key === 'Tab') {
    closeMenu()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeMenu(true)
    return
  }
  let next = current
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (current + 1 + items.length) % items.length
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (current - 1 + items.length) % items.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.length - 1
  else return
  event.preventDefault()
  items[next]?.focus()
}

function runMenuAction(action: 'templates' | 'cancel'): void {
  if (props.busy) return
  closeMenu()
  if (action === 'templates') emit('open-templates')
  else emit('cancel')
}

/** 点外部 / Esc 关菜单：只靠 mouseleave 在触控板与窄屏上收不起来 */
function onDocPointerDown(event: MouseEvent): void {
  if (!menuOpen.value) return
  if (menuWrap.value?.contains(event.target as Node)) return
  closeMenu()
}

function onDocKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && menuOpen.value) {
    event.stopPropagation()
    closeMenu(true)
  }
}

watch(menuOpen, (open) => {
  if (open) {
    document.addEventListener('mousedown', onDocPointerDown)
    document.addEventListener('keydown', onDocKeydown)
  } else {
    document.removeEventListener('mousedown', onDocPointerDown)
    document.removeEventListener('keydown', onDocKeydown)
  }
})

watch(() => props.busy, (busy) => {
  if (busy) closeMenu()
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocPointerDown)
  document.removeEventListener('keydown', onDocKeydown)
})
</script>

<template>
  <section id="editor-tabpanel" class="editor" role="tabpanel" :aria-labelledby="tabLabelledBy" :style="{ '--editor-zoom': String(zoomPercent / 100) }" @wheel="onEditorWheel">
    <div class="ed-head">
      <input class="title-input bare" :value="title" placeholder="标题" maxlength="200" @input="onTitle" />

      <span v-if="saveStatus" class="save-status status-text" role="status">{{ saveStatus }}</span>
      <div class="ed-actions">
        <button type="button" class="btn-primary" data-test="editor-save" :disabled="!canSave || busy" :aria-busy="saving" @click="emit('save')">{{ saving ? '保存中…' : '保存' }}</button>
        <button type="button" class="btn-ghost branch-summary" data-test="branch-picker" :title="`选择分支（当前：${branchName || '未选'}）`" @click="emit('open-branch-picker')"><span class="bname">{{ branchName || '未选分支' }}</span></button>
        <div class="action-group" role="group" aria-label="编辑器操作" data-test="editor-action-group">
          <button type="button" class="btn-ghost property-trigger" data-test="editor-properties-toggle" title="编辑属性" aria-label="编辑属性" :aria-expanded="propertiesOpen" @click="emit('open-properties')">
            <span class="property-summary">{{ security }}</span>
            <NavIcon name="chevron" :size="12" />
          </button>
          <div class="segmented" role="group" aria-label="编辑模式">
            <button type="button" :aria-pressed="!preview" @click="preview = false">编辑</button>
            <button type="button" :aria-pressed="preview" @click="preview = true">预览</button>
          </div>

        <!--
          编辑区缩放（#13）：点一下复位。倍率直接写在按钮上，
          比藏在设置里更容易发现"原来这里能缩放"。
        -->
        <button
          type="button"
          class="btn-ghost zoom-btn"
          :class="{ zoomed: zoomPercent !== 100 }"
          data-test="zoom-reset"
          :title="`正文缩放 ${zoomPercent}%（Ctrl + 滚轮调整，点击复位）`"
          @click="resetZoom"
        >
          {{ zoomPercent }}%
        </button>

        <button
          type="button"
          class="btn-ghost tool-button"
          :title="inspectorOpen ? '收起检查器（Esc）' : '展开检查器'"
          :aria-pressed="inspectorOpen"
          data-test="inspector-toggle"
          @click="emit('toggle-inspector')"
        >
          <NavIcon name="panel" :size="14" />
        </button>

        <div ref="menuWrap" class="menu-wrap">
          <button
            ref="menuButton"
            type="button"
            class="btn-ghost tool-button"
            title="更多"
            aria-haspopup="menu"
            :aria-expanded="menuOpen"
            :disabled="busy"
            data-test="editor-menu"
            @click="toggleMenu"
          >
            <NavIcon name="more" :size="14" />
          </button>
          <div v-if="menuOpen" class="menu overflow-menu" role="menu" aria-label="更多编辑器操作" @keydown="onMenuKeydown">
            <button :ref="(el) => setMenuItem(el, 0)" type="button" class="menu-item" role="menuitem" tabindex="-1" :disabled="busy" @click="runMenuAction('templates')">
              <NavIcon name="pencil" :size="12" />模板管理
            </button>
            <button
              v-if="editing"
              :ref="(el) => setMenuItem(el, 1)"
              type="button"
              class="menu-item"
              role="menuitem"
              tabindex="-1"
              :disabled="busy"
              @click="runMenuAction('cancel')"
            >
              <NavIcon name="close" :size="12" />取消编辑
            </button>
            <div v-if="editing" class="menu-sep" />
            <button v-if="editing" :ref="(el) => setMenuItem(el, 2)" type="button" class="menu-item danger" role="menuitem" tabindex="-1" :disabled="busy" @click="onDelete">
              <NavIcon name="trash" :size="12" />删除条目
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>

      <div
        v-if="!preview"
        class="edit-workspace"
        :class="{ 'drag-active': dragActive }"
        data-test="editor-drop-zone"
        @dragenter="onDragEnter"
        @dragover="onDragOver"
        @dragleave="onDragLeave"
        @drop="onDrop"
      >
        <textarea
          ref="bodyEl"
          class="body-input"
          :value="bodyMd"
          placeholder="正文（Markdown）：写了什么、当时什么感觉、为什么重要"
          aria-describedby="editor-drop-hint"
          @input="onBody"
          @paste="onPaste"
        />
        <p id="editor-drop-hint" class="drop-hint">可拖入图片插入正文，其他文件将作为附件</p>
        <div v-if="dragActive" class="drop-feedback" role="status" aria-live="polite">松开以导入文件</div>
        <section v-if="editableImages.length" class="image-strip" aria-label="正文图片" data-test="editor-image-strip">
          <div class="image-strip-head">
            <span>正文图片 · {{ editableImages.length }}</span>
            <span class="status-text">选择图片调整显示宽度</span>
          </div>
          <div class="image-list" role="list">
            <button
              v-for="image in editableImages"
              :key="image.key"
              type="button"
              role="listitem"
              class="image-card"
              :class="{ selected: selectedImageKey === image.key }"
              :aria-pressed="selectedImageKey === image.key"
              :aria-label="`选择图片 ${image.alt || image.sha256.slice(0, 8)}`"
              :data-image-key="image.key"
              @click="selectedImageKey = image.key"
              @keydown.enter.space.prevent="selectedImageKey = image.key"
            >
              <img v-if="imageSource(image.sha256)" :src="imageSource(image.sha256)!" :alt="image.alt" />
              <span v-else class="image-unavailable">图片读取中</span>
              <span>{{ image.width ? `${image.width}%` : '原始' }}</span>
            </button>
          </div>
          <div v-if="selectedImage" class="image-size-controls" role="group" aria-label="图片显示宽度" data-test="editor-image-size-controls">
            <button type="button" :aria-pressed="selectedImage.width === null" @click="setImageWidth(null)" @keydown.enter.space.prevent="setImageWidth(null)">原始</button>
            <button v-for="width in IMAGE_WIDTHS" :key="width" type="button" :aria-pressed="selectedImage.width === width" @click="setImageWidth(width)" @keydown.enter.space.prevent="setImageWidth(width)">{{ width }}%</button>
          </div>
        </section>
      </div>
      <div v-else class="preview" v-html="rendered" />

  </section>
</template>

<style scoped>
.editor {
  /* inspector 打开时由父级给 padding-right，这里只负责铺满 */
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  padding: 12px 14px;
  gap: 10px;
  position: relative;
}

.save-status {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: var(--fs-sm);
}

.ed-head {
  min-height: 28px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ed-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: inherit;
  max-width: 100%;
  margin-left: auto;
}

.ed-actions > * {
  flex-shrink: 0;
  white-space: nowrap;
}

.property-trigger {
  max-width: 180px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--dim);
}

.branch-summary { max-width: 110px; height: 28px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dim); font-size: var(--fs-xs); }

.property-summary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-xs);
}

/*
 * 缩放按钮（#13）：宽度随百分比变（100% → 200%），
 * 固定宽会把 "100%" 挤断行。默认态故意很淡 ——
 * 它是"告知当前倍率 + 复位"，不是主操作。
 */
.zoom-btn {
  height: 28px;
  background: var(--ctl-bg);
  width: auto;
  min-width: 44px;
  padding: 0 6px;
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  color: var(--dim);
}

.zoom-btn.zoomed {
  color: var(--accent);
  border-color: var(--accent-line);
  background: var(--accent-faint);
}

.title-input {
  flex: 1 1 9ch;
  min-width: 0;
  font-size: var(--fs-xl);
  font-weight: 600;
  color: var(--text);
  background: none;
  border: 0;
  outline: none;
  font-family: inherit;
}

.title-input::placeholder {
  color: var(--dim);
  font-weight: 500;
}

/*
 * 元信息行（S14b）：角色 / 分支 / 模板 / 密级四种 pill **必须同高同字**。
 * 之前角色 pill 是 10px 字、下拉 pill 是 11px 字、各自 padding 也不同，
 * 并排放着高矮不齐 —— 用户一眼就看出来了（「大小还是没统一」）。
 * 现在统一到 24px 高、12px 字，SelectField 的 pill 也按这一组值走。
 */
/*
 * 模板 / 密级两个下拉：形状完全由 SelectField 的 pill 变体负责。
 * 外层不再包一层带边框的 .pill —— 那会变成"框中框"（用户指出的边框重复）。
 */

/*
 * 正文框：外观交给 base.css 的控件层（C 方向：填充色 + 8px 圆角 + 无边框），
 * 这里只保留"编辑区"特有的东西：等宽字体、行高、内边距、可选中。
 * 原来自己写一套 1px 边框 + 4px 圆角，会和旁边 8px 的控件并列看着不齐。
 */
.body-input {
  flex: 1;
  min-height: 120px;
  width: 100%;
  resize: none;
  padding: 10px 12px;
  color: var(--text);
  font-family: var(--font-mono);
  /* 缩放系数独立于字号设置（#13）：两者相乘，互不覆盖 */
  font-size: calc(var(--fs-md) * var(--editor-zoom, 1));
  line-height: 1.7;
  outline: none;
  user-select: text;
}

.edit-workspace { flex:1;min-height:120px;display:flex;flex-direction:column;gap:8px;overflow:hidden }
.edit-workspace.drag-active { position:relative;outline:2px solid var(--accent);outline-offset:-2px;background:var(--accent-faint) }
.edit-workspace .body-input { min-height:90px }
.drop-hint { margin:-4px 2px 0;color:var(--dim);font-size:var(--fs-xs) }
.drop-feedback { position:absolute;z-index:3;inset:8px;display:grid;place-items:center;border:1px dashed var(--accent);border-radius:var(--ctl-radius);background:color-mix(in srgb,var(--panel) 88%,transparent);color:var(--accent);font-size:var(--fs-sm);pointer-events:none }
.image-strip { flex:none;max-height:210px;overflow:auto;padding:8px;border:1px solid var(--line);border-radius:var(--ctl-radius);background:var(--panel) }
.image-strip-head { display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px;font-size:var(--fs-sm) }
.image-list { display:flex;gap:8px;overflow-x:auto;padding:1px 1px 6px }
.image-card { flex:0 0 112px;height:82px;display:grid;grid-template-rows:minmax(0,1fr) auto;gap:3px;padding:5px;border:1px solid var(--line);border-radius:var(--ctl-radius);background:var(--ctl-bg);color:var(--muted);font-size:var(--fs-xs) }
.image-card img { width:100%;height:54px;object-fit:contain;min-width:0 }
.image-card.selected { border-color:var(--accent);box-shadow:0 0 0 1px var(--accent-line);color:var(--text) }
.image-unavailable { display:grid;place-items:center;color:var(--dim) }
.image-size-controls { display:flex;flex-wrap:wrap;gap:5px;padding-top:2px }
.image-size-controls button { min-width:46px;height:26px;padding:0 8px;border-radius:999px }
.image-size-controls button[aria-pressed="true"] { border-color:var(--accent);background:var(--accent-faint);color:var(--accent) }

@media (max-height: 520px) {
  .image-strip { max-height:154px }
  .image-card { height:66px }
  .image-card img { height:38px }
}

.preview {
  flex: 1;
  min-height: 120px;
  overflow: auto;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 10px 12px;
  /* 和正文用同一个缩放系数（#13），编辑态和预览态的字号才一致 */
  font-size: calc(var(--fs-md) * var(--editor-zoom, 1));
  user-select: text;
}

.preview :deep(p) {
  margin: 5px 0;
}

.preview :deep(h2),
.preview :deep(h3),
.preview :deep(h4) {
  font-size: var(--fs-lg);
  margin: 8px 0 4px;
  color: var(--text);
}

.preview :deep(code) {
  font-family: var(--font-mono);
  font-size: var(--fs-sm);
  background: rgba(255, 255, 255, 0.06);
  padding: 0 4px;
  border-radius: 2px;
}

.preview :deep(ul) {
  padding-left: 16px;
  list-style: disc;
}

.preview :deep(a) {
  color: var(--accent);
}

.preview :deep(img) { display:block;max-width:100%;height:auto;margin:8px auto }

</style>
