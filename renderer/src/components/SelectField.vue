<script setup lang="ts">
/**
 * 自绘下拉（S14b）。
 *
 * ## 为什么不能用原生 <select>
 *
 * 用户的原话是「这些按钮和下拉框还是初始样式，还是这么土」。原生 `<select>` 的
 * 弹层由系统绘制，**CSS 完全改不动**——只能改那个闭合框，改不了展开后那张列表。
 * 所以只能自己画：一个按钮 + 一个列表。
 *
 * ## 为什么弹层 Teleport 到 body
 *
 * 侧栏、编辑器、弹窗里都有下拉。如果弹层留在组件内部，任何祖先有
 * `overflow: hidden/auto` 就会把它裁掉一半（侧栏正是 overflow hidden）。
 * 所以算好位置、挂到 body、用 `position: fixed` —— 它在哪儿都不会被裁。
 *
 * ## 键盘行为要齐全
 *
 * 自绘控件的通病是"鼠标能用、键盘废了"。这里按 WAI-ARIA combobox 的最小集实现：
 * ↑↓ 移动、Enter 选中、Esc 关闭、Home/End 跳首尾、打开后焦点留在触发按钮。
 */
import { computed, nextTick, ref } from 'vue'
import { usePopover } from '../composables/usePopover'

export interface SelectOption {
  value: string
  label: string
  /** 选项右侧的补充说明（如「默认」） */
  hint?: string
  /** 当前上下文不可用时保留说明，但禁止选择。 */
  disabled?: boolean
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: SelectOption[]
    /** 没选时的占位文案 */
    placeholder?: string
    disabled?: boolean
    /** field = 表单里的输入框大小；pill = 编辑器元信息条里的小胶囊 */
    variant?: 'field' | 'pill'
    /** 列表最大高度（选项多时滚动） */
    maxHeight?: number
    /** 无障碍标签（没有可见 label 时必填） */
    ariaLabel?: string
  }>(),
  { placeholder: '未选', variant: 'field', maxHeight: 260 }
)

const emit = defineEmits<{ (event: 'update:modelValue', value: string): void }>()

const scrollActiveIntoView = (): void => {
  nextTick(() => {
    document.querySelector<HTMLElement>('[data-popover] .is-active')?.scrollIntoView({ block: 'nearest' })
  })
}

const menuEl = ref<HTMLElement | null>(null)
const { open, triggerEl, style: menuStyle, openPopover, closePopover, toggle, reposition } = usePopover({
  maxHeight: props.maxHeight,
  onOpened: scrollActiveIntoView,
  popoverEl: menuEl
})

const activeIndex = ref(-1)
const current = computed(() => props.options.find((option) => option.value === props.modelValue) ?? null)

function openMenu(): void {
  if (props.disabled || open.value) return
  const index = props.options.findIndex((option) => option.value === props.modelValue)
  activeIndex.value = index >= 0 ? index : 0
  openPopover()
}

function pick(option: SelectOption): void {
  if (option.disabled) return
  emit('update:modelValue', option.value)
  closePopover()
}

function move(delta: number): void {
  if (!props.options.length) return
  let next = activeIndex.value
  for (let step = 0; step < props.options.length; step += 1) {
    next = (next + delta + props.options.length) % props.options.length
    if (!props.options[next]?.disabled) break
  }
  activeIndex.value = next
  scrollActiveIntoView()
}

function onKeydown(event: KeyboardEvent): void {
  const key = event.key
  if (!open.value) {
    /* 关闭态：↓/Enter/Space 都能打开，符合"可点就能按"的直觉 */
    if (key === 'ArrowDown' || key === 'Enter' || key === ' ') {
      event.preventDefault()
      openMenu()
    }
    return
  }
  if (key === 'Escape') {
    event.preventDefault()
    closePopover()
    return
  }
  if (key === 'ArrowDown') {
    event.preventDefault()
    move(1)
    return
  }
  if (key === 'ArrowUp') {
    event.preventDefault()
    move(-1)
    return
  }
  if (key === 'Home') {
    event.preventDefault()
    activeIndex.value = 0
    return
  }
  if (key === 'End') {
    event.preventDefault()
    activeIndex.value = props.options.length - 1
    return
  }
  if (key === 'Enter' || key === ' ') {
    event.preventDefault()
    const option = props.options[activeIndex.value]
    if (option) pick(option)
  }
}

/* 供父组件在布局变化时手动重新定位；triggerEl 一并暴露，模板里的 ref 绑定要用它 */
defineExpose({ reposition, triggerEl })
</script>

<template>
  <div class="select-wrap" :class="[variant === 'pill' ? 'is-pill' : variant, { open, disabled }]">
    <button
      ref="triggerEl"
      type="button"
      class="trigger"
      role="combobox"
      :aria-label="ariaLabel"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :disabled="disabled"
      @click="toggle"
      @keydown="onKeydown"
    >
      <span class="value" :class="{ placeholder: !current }">{{ current?.label ?? placeholder }}</span>
      <i class="caret" aria-hidden="true" />
    </button>

    <Teleport to="body">
      <div v-if="open" ref="menuEl" class="ctl-menu menu" data-popover :style="menuStyle" role="listbox">
        <button
          v-for="(option, index) in options"
          :key="option.value"
          type="button"
          class="ctl-menu-item option"
          :class="{ 'is-on': option.value === modelValue, 'is-active': index === activeIndex }"
          role="option"
          :aria-selected="option.value === modelValue"
          :aria-disabled="option.disabled || undefined"
          :disabled="option.disabled"
          @click="pick(option)"
          @mouseenter="activeIndex = index"
        >
          <span class="label">{{ option.label }}</span>
          <span v-if="option.hint" class="hint">{{ option.hint }}</span>
          <span v-if="option.value === modelValue" class="ctl-menu-tick" aria-hidden="true">✓</span>
        </button>
        <p v-if="!options.length" class="ctl-menu-empty">没有可选项</p>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.select-wrap {
  position: relative;
  display: inline-block;
  min-width: 0;
}

.trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  background: var(--ctl-bg);
  border: 1px solid var(--ctl-line);
  border-radius: var(--ctl-radius);
  color: var(--ctl-fg);
  font-family: inherit;
  font-size: var(--fs-md);
  padding: 6px 10px;
  cursor: pointer;
  text-align: left;
  transition: background 120ms, border-color 120ms;
}

.trigger:hover {
  background: var(--ctl-bg-hover);
}

.select-wrap.open .trigger,
.trigger:focus-visible {
  background: var(--ctl-bg-focus);
  border-color: var(--ctl-line-focus);
  outline: none;
}

.trigger:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.value.placeholder {
  color: var(--dim);
}

.caret {
  flex: 0 0 auto;
  width: 0;
  height: 0;
  border-left: 4px solid transparent;
  border-right: 4px solid transparent;
  border-top: 4px solid var(--ctl-fg-dim);
  transition: transform 120ms;
}

.select-wrap.open .caret {
  transform: rotate(180deg);
}

/*
 * pill：编辑器元信息条里的小胶囊（模板 / 密级）。
 * 尺寸必须和旁边的角色 / 分支 pill 完全一致（24px 高、12px 字）——
 * 不写死的话就会出现"两个胶囊一高一矮"，那是用户一眼能看出来的不统一。
 */
.is-pill .trigger {
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: var(--fs-md);
  background: transparent;
  border-color: var(--line-strong);
  color: var(--muted);
  gap: 6px;
}

.is-pill .trigger:hover {
  background: var(--ctl-bg-hover);
  border-color: var(--accent-line);
  color: var(--text);
}

.is-pill.open .trigger {
  background: var(--ctl-bg-focus);
  border-color: var(--ctl-line-focus);
  color: var(--text);
}

.is-pill .caret {
  border-top-color: currentColor;
}

/*
 * 弹层的容器 / 选项 / 勾 / 空态由 base.css 的 .ctl-menu 家族统一画
 * （和 NumberCombo 共用一套，避免两个下拉长得不一样）。
 * 这里只留下拉特有的差异：最宽 340px —— 再宽就该换控件了。
 * 宽度还用 max-content：fixed + 只给 left 时若不定宽，浏览器会按剩余空间撑满，
 * 一个 60px 的胶囊下拉能弹出 700px 宽的面板。
 */
.menu {
  max-width: 340px;
}

/* 选项内部：标签吃掉剩余宽度并省略，右侧提示与勾固定 */
.label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hint {
  font-size: var(--fs-xs);
  color: var(--dim);
}

.option.is-on .hint {
  color: var(--accent);
  opacity: 0.75;
}

.option:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
