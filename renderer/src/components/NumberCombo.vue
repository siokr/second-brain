<script setup lang="ts">
/**
 * 数字组合框：可以直接输入数值，也可以从下拉里挑预设（S14b · 用户 Q5/Q9）。
 *
 * ## 为什么不是滑杆
 *
 * 用户先选了「百分比滑杆」，随后改主意：
 * 「调节字号直接改为下拉兼输入的形式调节单位px」。
 * 理由站得住：滑杆只能给个模糊的相对量，而**用户想知道自己设的是多少 px**，
 * 也想直接敲一个数。滑杆做不到"精确输入"。
 *
 * ## 输入的处理
 *
 * 边输入边生效（合法数值立刻应用），但**不夹取**：敲 `1` 的时候不该被夹成 10，
 * 否则永远打不出 13。失焦或回车时才夹到 [min, max] 并把显示纠正回来。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { usePopover } from '../composables/usePopover'

const props = withDefaults(
  defineProps<{
    modelValue: number
    min: number
    max: number
    /** 下拉里的预设值 */
    presets: number[]
    /** 单位后缀，如 px */
    unit?: string
    ariaLabel: string
    disabled?: boolean
  }>(),
  { unit: 'px' }
)

const emit = defineEmits<{ (event: 'update:modelValue', value: number): void }>()

const { open, triggerEl, style: menuStyle, openPopover, closePopover, toggle } = usePopover({
  maxHeight: 220,
  onOpened: () => nextTick(() => document.querySelector<HTMLElement>('[data-popover] .is-on')?.scrollIntoView({ block: 'nearest' }))
})

/** 显示值单独存：用户敲到一半（比如 "1"）时不能把输入框改写成夹取后的值 */
const text = ref(String(props.modelValue))

watch(
  () => props.modelValue,
  (value) => {
    text.value = String(value)
  }
)

const activeIndex = ref(-1)
const current = computed(() => props.modelValue)

function clamp(value: number): number {
  return Math.min(props.max, Math.max(props.min, Math.round(value)))
}

function apply(value: number): void {
  emit('update:modelValue', clamp(value))
}

/** 边打边应用：只在能解析出合法数字时生效，避免把输入框里的中间态吃掉 */
function onInput(event: Event): void {
  text.value = (event.target as HTMLInputElement).value
  const parsed = Number(text.value)
  if (Number.isFinite(parsed) && parsed >= props.min && parsed <= props.max) apply(parsed)
}

function commit(): void {
  const parsed = Number(text.value)
  const next = Number.isFinite(parsed) && text.value.trim() !== '' ? clamp(parsed) : props.modelValue
  emit('update:modelValue', next)
  text.value = String(next)
}

function pickPreset(value: number): void {
  emit('update:modelValue', value)
  text.value = String(value)
  closePopover()
}

function step(delta: number): void {
  apply(props.modelValue + delta)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault()
    commit()
    closePopover(false)
    return
  }
  if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    closePopover()
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    step(1)
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    step(-1)
  }
}

function openList(): void {
  if (props.disabled) return
  const index = props.presets.findIndex((value) => value === props.modelValue)
  activeIndex.value = index >= 0 ? index : 0
  openPopover()
}

/* triggerEl 用在模板的 ref 绑定上；一并暴露，同时也让 TS 认它是"用到了" */
defineExpose({ triggerEl })
</script>

<template>
  <div class="num-combo" :class="{ open }">
    <input
      :value="text"
      type="text"
      inputmode="numeric"
      class="num bare"
      :aria-label="ariaLabel"
      :disabled="disabled"
      @input="onInput"
      @keydown="onKeydown"
      @blur="commit"
    />
    <span class="unit">{{ unit }}</span>
    <button
      ref="triggerEl"
      type="button"
      class="caret-btn"
      :aria-label="`${ariaLabel}预设值`"
      :aria-expanded="open"
      :disabled="disabled"
      @click="toggle"
      @keydown.down.prevent="openList"
    >
      <i class="caret" aria-hidden="true" />
    </button>

    <Teleport to="body">
      <div v-if="open" class="presets" data-popover :style="menuStyle" role="listbox">
        <button
          v-for="(value, index) in presets"
          :key="value"
          type="button"
          class="preset"
          :class="{ 'is-on': value === current, 'is-active': index === activeIndex }"
          role="option"
          :aria-selected="value === current"
          @click="pickPreset(value)"
          @mouseenter="activeIndex = index"
        >
          <span>{{ value }} {{ unit }}</span>
          <span v-if="value === current" class="tick">✓</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.num-combo {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  /* 与设置里的按钮、输入框统一 30px 高，否则并排时高矮不齐 */
  height: 30px;
  background: var(--ctl-bg);
  border: 1px solid var(--ctl-line);
  border-radius: var(--ctl-radius);
  padding: 0 4px 0 0;
  transition: background 120ms, border-color 120ms;
}

.num-combo:hover {
  background: var(--ctl-bg-hover);
}

.num-combo:focus-within,
.num-combo.open {
  background: var(--ctl-bg-focus);
  border-color: var(--ctl-line-focus);
}

/* 输入框自己不带外观：外框由 .num-combo 画，否则会变成"框中框" */
.num-combo .num {
  width: 44px;
  background: transparent;
  border: 0;
  padding: 5px 2px 5px 9px;
  color: var(--ctl-fg);
  font-family: inherit;
  font-size: var(--fs-md);
  text-align: left;
  outline: none;
}

.num-combo .num:hover,
.num-combo .num:focus {
  background: transparent;
  border-color: transparent;
}

.unit {
  font-size: var(--fs-xs);
  color: var(--dim);
  user-select: none;
}

.caret-btn {
  display: grid;
  place-items: center;
  width: 18px;
  height: 22px;
  padding: 0;
  background: none;
  border: 0;
  cursor: pointer;
  color: var(--ctl-fg-dim);
}

.caret {
  width: 0;
  height: 0;
  border-left: 4px solid transparent;
  border-right: 4px solid transparent;
  border-top: 4px solid currentColor;
  transition: transform 120ms;
}

.num-combo.open .caret {
  transform: rotate(180deg);
}

.presets {
  position: fixed;
  z-index: 90;
  overflow: auto;
  display: flex;
  flex-direction: column;
  /* 同 SelectField：按内容收窄，否则 fixed 元素会撑满剩余宽度 */
  width: max-content;
  max-width: 200px;
  padding: 5px;
  background: var(--menu-bg);
  border: 1px solid var(--menu-line);
  border-radius: var(--menu-radius);
  box-shadow: var(--menu-shadow);
}

.preset {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 9px;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-family: inherit;
  font-size: var(--fs-md);
  cursor: pointer;
  white-space: nowrap;
}

.presets .preset.is-active {
  background: var(--opt-hover);
  color: var(--text);
}

.presets .preset.is-on {
  background: var(--opt-on-bg);
  color: var(--accent);
}

.tick {
  font-size: var(--fs-sm);
}
</style>
