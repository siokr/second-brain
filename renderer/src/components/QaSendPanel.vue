<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { QaCandidate, QaPreviewResult, QaSendFailure } from '@shared/qa'

const props = defineProps<{ requestId: string; question: string; candidates: QaCandidate[] }>()
const emit = defineEmits<{ cancel: []; stale: [] }>()
const rows = ref(props.candidates.map(item => ({ ...item, original: item.text, included: true })))
const selected = computed(() => rows.value.filter(row => row.included))
const valid = computed(() => selected.value.length > 0 && selected.value.every(row =>
  row.text.trim() && row.original.includes(row.text)
))
const preview = shallowRef<Extract<QaPreviewResult, { ok: true }> | null>(null)
const busy = ref(false)
const error = ref('')
const done = ref(false)
const heading = ref<HTMLElement>()
let epoch = 0

function focusHeading(): void {
  void nextTick(() => {
    heading.value?.focus({ preventScroll: true })
    heading.value?.scrollIntoView({ block: 'nearest' })
  })
}
onMounted(focusHeading)

function discard(): void {
  epoch++
  preview.value = null
  busy.value = false
  window.bridge.qaCancel()
}

onBeforeUnmount(discard)

function edit(): void {
  discard()
  error.value = ''
  focusHeading()
}

function fail(code: QaSendFailure['code']): void {
  discard()
  if (code === 'STALE') {
    emit('stale')
    return
  }
  if (code === 'UNCONFIGURED') error.value = '请先在设置中配置 AI 服务、模型和 API 密钥。'
  else if (code === 'INVALID') error.value = '请检查问题和片段，只保留连续原文。'
  else error.value = '无法核对发送内容，请检查 AI 设置后重新预览。'
}

async function review(): Promise<void> {
  if (busy.value || !valid.value || preview.value || done.value) return
  const ticket = ++epoch
  busy.value = true
  error.value = ''
  try {
    const response = await window.bridge.qaPreview({
      requestId: props.requestId,
      question: props.question,
      sources: selected.value.map(({ ref, text }) => ({ ref, text }))
    })
    if (ticket !== epoch) return
    if (!response.ok) return fail(response.code)
    preview.value = response
    focusHeading()
  } catch {
    if (ticket === epoch) fail('UNAVAILABLE')
  } finally {
    if (ticket === epoch) busy.value = false
  }
}

async function confirm(): Promise<void> {
  if (busy.value || !preview.value || done.value) return
  const ticket = ++epoch
  busy.value = true
  try {
    const response = await window.bridge.qaConfirm(preview.value.previewId)
    if (ticket !== epoch) return
    if (!response.ok) return fail(response.code)
    preview.value = null
    done.value = true
    focusHeading()
  } catch {
    if (ticket === epoch) fail('UNAVAILABLE')
  } finally {
    if (ticket === epoch) busy.value = false
  }
}
</script>

<template>
  <section class="send" @keydown.esc.stop="emit('cancel')">
    <div class="head">
      <h4 ref="heading" tabindex="-1">{{ done ? '模拟完成' : preview ? '发送预览' : '选择片段' }}</h4>
      <button type="button" class="btn-ghost" data-test="qa-cancel" @click="emit('cancel')">
        {{ done ? '返回依据' : '取消' }}
      </button>
    </div>
    <p v-if="done" role="status" data-test="qa-simulated">已在本机模拟发送，未上传内容或生成回答。</p>
    <div v-else-if="preview" class="stack" data-test="qa-send-preview">
      <dl>
        <dt>目标服务</dt>
        <dd data-test="qa-service">{{ preview.endpoint }}</dd>
        <dt>模型</dt>
        <dd data-test="qa-model">{{ preview.model }}</dd>
        <dt>问题</dt>
        <dd data-test="qa-send-question">{{ preview.question }}</dd>
      </dl>
      <p v-for="item in preview.sources" :key="item.ref" class="passage">
        <strong>[{{ item.ref }}]</strong> <span data-test="qa-send-passage">{{ item.text }}</span>
      </p>
      <p class="notice">问题也可能包含隐私。实际发送后无法撤回。本次仅在本机模拟，不上传。</p>
      <div class="actions">
        <button class="btn-ghost" type="button" data-test="qa-revise" :disabled="busy" @click="edit">调整片段</button>
        <button class="btn-primary" type="button" data-test="qa-confirm" :disabled="busy" @click="confirm">确认模拟发送</button>
      </div>
    </div>
    <template v-else>
      <p class="notice">可取消勾选或截短片段，只保留连续原文。标题仅供核对，不随片段发送。</p>
      <div v-for="row in rows" :key="row.ref" class="choice">
        <label>
          <input v-model="row.included" data-test="qa-include" type="checkbox" :disabled="busy" />
          <span>[{{ row.ref }}] {{ row.title || '（无标题）' }}</span>
        </label>
        <template v-if="row.included">
          <textarea
            v-model="row.text" data-test="qa-excerpt" :aria-label="'片段 ' + row.ref" rows="3"
            :disabled="busy" spellcheck="false" autocomplete="off"
          />
          <div v-if="row.text !== row.original" class="adjust">
            <span v-if="!row.text.trim() || !row.original.includes(row.text)" role="alert">请保留一段连续原文。</span>
            <button type="button" class="btn-ghost" :disabled="busy" @click="row.text = row.original">恢复原文</button>
          </div>
        </template>
      </div>
      <p v-if="error" role="alert" data-test="qa-send-error">{{ error }}</p>
      <button type="button" data-test="qa-review" class="btn-primary" :disabled="busy || !valid" @click="review">
        {{ busy ? '正在核对…' : '预览发送内容' }}
      </button>
    </template>
  </section>
</template>

<style scoped>
.send, .stack, .choice { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.head, .actions, .adjust { display: flex; justify-content: space-between; gap: 4px; flex-wrap: wrap; align-items: center; }
.head { position: sticky; top: 0; background: var(--panel); }
h4, p, dl, dd { margin: 0; line-height: 1.6; }
h4 { font-size: var(--fs-md); }
.notice, dt, .adjust { color: var(--muted); font-size: var(--fs-xs); }
dt:not(:first-child) { margin-top: 8px; }
.passage, .choice { border-top: 1px solid var(--line); padding-top: 10px; }
dd, .passage span { white-space: pre-wrap; }
.choice { gap: 6px; }
label { display: flex; align-items: baseline; gap: 6px; cursor: pointer; }
input { margin: 0; flex: none; }
textarea { resize: vertical; min-width: 0; }
[role="alert"] { color: var(--warn-fg); font-size: var(--fs-sm); }
</style>
