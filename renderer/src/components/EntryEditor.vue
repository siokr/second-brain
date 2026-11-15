<script setup lang="ts">
/**
 * 编辑器（U14 / U16 / U19）。
 *
 * S4.6 的三处改动：
 * - 分支名从死文字 `<span class="pill">` 变成可点按钮，唤出浮层树（U16）
 * - 标题栏右侧加 inspector 开关；打开时编辑器给检查器让出空间（U19）
 * - 「删除条目」从动作条移进右上角 ⋯ 菜单；动作条只留一个主要按钮（U14 / U11）
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { SECURITY_LEVELS, type FieldValue, type Role, type SecurityLevel, type Template } from '@shared/domain'
import { SECURITY_LABEL } from '../lib/format'
import { roleColor } from '../lib/colors'
import { renderMarkdown } from '../lib/markdown'
import { attachmentCacheVersion, imageFilesFrom } from '../lib/clipboard-images'
import { readBool, writeBool } from '../lib/storage'
import { useEditorZoom } from '../composables/useEditorZoom'
import type { SaveFeedback } from '../composables/useEditorSave'
import FieldTable from './FieldTable.vue'
import NavIcon from './NavIcon.vue'
import SelectField, { type SelectOption } from './SelectField.vue'

const props = defineProps<{
  title: string
  bodyMd: string
  security: SecurityLevel
  roleIds: string[]
  templateId: string
  fields: Record<string, FieldValue>
  templates: Template[]
  roles: Role[]
  activeTemplate: Template | null
  canSave: boolean
  busy: boolean
  saving: boolean
  editing: boolean
  branchName: string
  dirty: boolean
  saveFeedback: SaveFeedback | null
  /** 有选中条目时才允许开 inspector（没条目就没有附件/引用可看） */
  canInspect: boolean
  inspectorOpen: boolean
  /** 把附件 sha256 换成 data URL（#12 内嵌图片）；父组件持有缓存 */
  resolveAttachment?: (sha256: string) => string | null
}>()

const emit = defineEmits<{
  (event: 'title-change', value: string): void
  (event: 'body-change', value: string): void
  (event: 'paste-images', payload: { files: File[]; at: number }): void
  (event: 'security-change', value: SecurityLevel): void
  (event: 'template-change', value: string): void
  (event: 'role-toggle', payload: { roleId: string; on: boolean }): void
  (event: 'field-update', payload: { key: string; value: FieldValue }): void
  (event: 'save'): void
  (event: 'cancel'): void
  (event: 'delete'): void
  (event: 'open-templates'): void
  (event: 'open-branch-picker'): void
  (event: 'toggle-inspector'): void
}>()

const PROPS_OPEN_KEY = 'second-brain:editor-properties-open'
const propertiesOpen = ref(readBool(PROPS_OPEN_KEY, false))
const saveStatus = computed(() => {
  if (props.saveFeedback?.failed) return props.saveFeedback.message
  return props.dirty ? '未保存' : props.saveFeedback?.message
})
function toggleProperties(): void {
  propertiesOpen.value = !propertiesOpen.value
  writeBool(PROPS_OPEN_KEY, propertiesOpen.value)
}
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

/** 模板下拉的选项：第一项「无」= 不挂模板 */
const templateOptions = computed<SelectOption[]>(() => [
  { value: '', label: '无' },
  ...props.templates.map((template) => ({ value: template.id, label: template.name }))
])

const securityOptions = computed<SelectOption[]>(() =>
  SECURITY_LEVELS.map((level) => ({ value: level, label: SECURITY_LABEL[level] }))
)

function onSecurityValue(value: string): void {
  emit('security-change', value as SecurityLevel)
}

function onTemplateValue(value: string): void {
  emit('template-change', value)
}

function toggleRole(roleId: string): void {
  emit('role-toggle', { roleId, on: !props.roleIds.includes(roleId) })
}

function onDelete(): void {
  menuOpen.value = false
  emit('delete')
}

const menuWrap = ref<HTMLElement | null>(null)

/** 点外部 / Esc 关菜单：只靠 mouseleave 在触控板与窄屏上收不起来 */
function onDocPointerDown(event: MouseEvent): void {
  if (!menuOpen.value) return
  if (menuWrap.value?.contains(event.target as Node)) return
  menuOpen.value = false
}

function onDocKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && menuOpen.value) {
    event.stopPropagation()
    menuOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', onDocPointerDown)
  document.addEventListener('keydown', onDocKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocPointerDown)
  document.removeEventListener('keydown', onDocKeydown)
})
</script>

<template>
  <section class="editor" :style="{ '--editor-zoom': String(zoomPercent / 100) }" @wheel="onEditorWheel">
    <div class="ed-head">
      <input class="title-input bare" :value="title" placeholder="标题" maxlength="200" @input="onTitle" />

      <span v-if="saveStatus" class="save-status" role="status">{{ saveStatus }}</span>
      <div class="ed-actions">
        <button type="button" class="btn-primary" data-test="editor-save" :disabled="!canSave || busy" :aria-busy="saving" @click="emit('save')">{{ saving ? '保存中…' : '保存' }}</button>
        <button type="button" class="ctl-btn head-btn" data-test="editor-properties-toggle" :title="propertiesOpen ? '收起属性' : '展开属性'" :aria-label="propertiesOpen ? '收起属性' : '展开属性'" :aria-expanded="propertiesOpen" @click="toggleProperties"><NavIcon name="chevron" :size="14" /></button>
        <button type="button" class="ctl-btn segbtn" :class="{ on: !preview }" @click="preview = false">编辑</button>
        <button type="button" class="ctl-btn segbtn" :class="{ on: preview }" @click="preview = true">预览</button>

        <!--
          编辑区缩放（#13）：点一下复位。倍率直接写在按钮上，
          比藏在设置里更容易发现"原来这里能缩放"。
        -->
        <button
          type="button"
          class="ctl-btn head-btn zoom-btn"
          :class="{ zoomed: zoomPercent !== 100 }"
          data-test="zoom-reset"
          :title="`正文缩放 ${zoomPercent}%（Ctrl + 滚轮调整，点击复位）`"
          @click="resetZoom"
        >
          {{ zoomPercent }}%
        </button>

        <button
          type="button"
          class="ctl-btn head-btn"
          :class="{ on: inspectorOpen }"
          :disabled="!canInspect"
          :title="canInspect ? (inspectorOpen ? '收起附件与引用（Esc）' : '展开附件与引用') : '先保存或选中一条条目'"
          :aria-pressed="inspectorOpen"
          data-test="inspector-toggle"
          @click="emit('toggle-inspector')"
        >
          <NavIcon name="panel" :size="14" />
        </button>

        <div ref="menuWrap" class="menu-wrap">
          <button
            type="button"
            class="ctl-btn head-btn"
            title="更多"
            aria-haspopup="menu"
            :aria-expanded="menuOpen"
            data-test="editor-menu"
            @click="menuOpen = !menuOpen"
          >
            <NavIcon name="more" :size="14" />
          </button>
          <div v-if="menuOpen" class="menu" role="menu">
            <button type="button" class="menu-item" role="menuitem" @click="emit('open-templates'); menuOpen = false">
              <NavIcon name="pencil" :size="12" />模板管理
            </button>
            <button
              v-if="editing"
              type="button"
              class="menu-item"
              role="menuitem"
              @click="menuOpen = false; emit('cancel')"
            >
              取消编辑
            </button>
            <div v-if="editing" class="menu-sep" />
            <button v-if="editing" type="button" class="menu-item danger" role="menuitem" @click="onDelete">
              <NavIcon name="trash" :size="12" />删除条目
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-show="propertiesOpen" class="ed-meta" data-test="editor-properties">
      <span class="meta-label">角色</span>
      <button
        v-for="role in roles"
        :key="role.id"
        type="button"
        class="pill role-pill"
        :class="{ on: roleIds.includes(role.id) }"
        :title="`同时属于：${role.name}`"
        @click="toggleRole(role.id)"
      >
        <i class="d" :style="{ background: roleColor(role) }" />{{ role.name }}
      </button>

      <span class="meta-label">分支</span>
      <!-- 分支名：可点，唤出浮层树（U16） -->
      <button
        type="button"
        class="pill branch-pill"
        :title="`选择分支（当前：${branchName || '未选'}）`"
        data-test="branch-picker"
        @click="emit('open-branch-picker')"
      >
        <span class="bname">{{ branchName || '未选分支' }}</span>
        <NavIcon name="chevron" :size="8" class="caret" />
      </button>

      <!--
        模板 / 密级：标签在左、下拉在右，**只画一层胶囊边框**。
        之前是「外层 .pill 有描边 + 内层下拉也有描边」，看着像双重边框 ——
        现在外层只当排版容器，边框由真正的控件（下拉自己）画一次。
      -->
      <span class="meta-label">模板</span>
      <SelectField
        :model-value="templateId"
        :options="templateOptions"
        variant="pill"
        ariaLabel="模板"
        @update:model-value="onTemplateValue"
      />

      <span class="meta-label">密级</span>
      <SelectField
        :model-value="security"
        :options="securityOptions"
        variant="pill"
        ariaLabel="密级"
        @update:model-value="onSecurityValue"
      />
    </div>

    <textarea
      v-if="!preview"
      ref="bodyEl"
      class="body-input"
      :value="bodyMd"
      placeholder="正文（Markdown）：写了什么、当时什么感觉、为什么重要"
      @input="onBody"
      @paste="onPaste"
    />
    <div v-else class="preview" v-html="rendered" />

    <FieldTable
      v-if="activeTemplate"
      :fields="activeTemplate.fields"
      :model="fields"
      @update="(key, value) => emit('field-update', { key, value })"
    />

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
  color: var(--dim);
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

/*
 * 缩放按钮（#13）：宽度随百分比变（100% → 200%），
 * 固定宽会把 "100%" 挤断行。默认态故意很淡 ——
 * 它是"告知当前倍率 + 复位"，不是主操作。
 */
.zoom-btn {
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
 * 右上角的「编辑 / 预览」分段按钮：用户说「右上角按钮也没改」。
 * 之前是 10px 字 + 2px 7px 内边距的细边框小按钮，比新的控件小一截。
 * 材质（底色 / 圆角 / hover）来自 base.css 的 .ctl-btn，这里只留尺寸与选中态。
 */
.segbtn {
  height: 28px;
  font-size: var(--fs-md);
  padding: 0 11px;
}

.segbtn.on {
  color: var(--accent);
  border-color: var(--accent-line);
  background: var(--opt-on-bg);
}

/* 面板开关 / 更多：28px，与列表头图标按钮一致 */
.head-btn {
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
}

.head-btn.on {
  color: var(--accent);
  background: var(--accent-soft);
}

.head-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

/*
 * 元信息行（S14b）：角色 / 分支 / 模板 / 密级四种 pill **必须同高同字**。
 * 之前角色 pill 是 10px 字、下拉 pill 是 11px 字、各自 padding 也不同，
 * 并排放着高矮不齐 —— 用户一眼就看出来了（「大小还是没统一」）。
 * 现在统一到 24px 高、12px 字，SelectField 的 pill 也按这一组值走。
 */
.ed-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 0 10px;
}

/* 元信息行里的纯文字标签（模板 / 密级），不画边框 */
.meta-label {
  font-size: var(--fs-sm);
  color: var(--dim);
  padding-left: 2px;
}

.pill {
  height: 24px;
  padding: 0 10px;
  font-size: var(--fs-md);
  border-radius: 999px;
  border: 1px solid var(--line-strong);
  color: var(--muted);
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.role-pill {
  opacity: 0.55;
}

.role-pill.on {
  opacity: 1;
  color: var(--text);
  border-color: color-mix(in srgb, currentColor 40%, var(--line-strong));
}

.pill .d {
  width: 5px;
  height: 5px;
  border-radius: 50%;
}

.branch-pill {
  max-width: 200px;
  cursor: pointer;
}

.branch-pill:hover {
  color: var(--accent);
  border-color: var(--accent-line);
}

.bname {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.caret {
  transform: rotate(90deg);
  opacity: 0.7;
}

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

</style>
