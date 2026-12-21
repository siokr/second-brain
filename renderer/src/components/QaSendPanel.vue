<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { qaMatchLabel } from '../lib/qa-match'
import type { QaCandidate, QaPreviewResult, QaDeliveryResult, QaAnswer, QaLocateResult } from '@shared/qa'

const props = defineProps<{ requestId: string; question: string; candidates: QaCandidate[] }>()
const emit = defineEmits<{ cancel: []; stale: [] }>()
const rows = ref(props.candidates.map(item => ({ ...item, original: item.text, included: item.match !== 'semantic' })))
function previewLabel(refId: string): string {
  const candidate = props.candidates.find(item => item.ref === refId)
  return candidate ? qaMatchLabel(candidate.match) : ''
}
const selected = computed(() => rows.value.filter(row => row.included))
const valid = computed(() => selected.value.length > 0 && selected.value.every(row =>
  row.text.trim() && row.original.includes(row.text)
))
const preview = shallowRef<Extract<QaPreviewResult, { ok: true }> | null>(null)
const busy = ref(false)
const error = ref('')
const done = ref(false)
const answer = shallowRef<QaAnswer | null>(null)
const elapsedMs = ref<number | null>(null)
const source = shallowRef<Extract<QaLocateResult, { ok: true }> | null>(null)
const highlight = ref<HTMLElement>()
const waiting = computed(() => busy.value && !!preview.value && !answer.value)
const caption = computed(() => {
  if (source.value) return '原文 · 只读'
  if (answer.value) return '云端回答'
  if (done.value) return '模拟完成'
  if (waiting.value) return '等待云端回答'
  return preview.value ? '确认发送' : '选择片段'
})
let returnTo: HTMLElement | null = null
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
  answer.value = null
  elapsedMs.value = null
  source.value = null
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

const errors: Record<Extract<QaDeliveryResult, { ok: false }>['code'], string> = {
  STALE: '',
  UNCONFIGURED: '请先在设置中配置 AI 服务、模型和 API 密钥。',
  INVALID: '请检查问题和片段，只保留连续原文。',
  UNAVAILABLE: '无法核对发送内容，请检查 AI 设置后重新预览。',
  TIMEOUT: '等待回答超时。请检查网络，重新预览后再试。',
  NETWORK: '无法连接 AI 服务。请检查网络和服务地址后重新预览。',
  CANCELLED: '已取消等待。已发送的内容无法撤回。',
  INVALID_RESPONSE: '回答或引用未通过校验。请核对片段后重新预览。',
  SERVICE: 'AI 服务未接受请求。请检查模型、额度和密钥后重新预览。'
}

function fail(code: keyof typeof errors): void {
  discard()
  if (code === 'STALE') {
    emit('stale')
    return
  }
  error.value = errors[code]
  focusHeading()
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
    const started = performance.now()
    const response = await window.bridge.qaConfirm(preview.value.previewId)
    if (ticket !== epoch) return
    if (!response.ok) return fail(response.code)
    if (response.simulated) preview.value = null
    else {
      answer.value = response.answer
      await nextTick()
      if (ticket !== epoch) return
      elapsedMs.value = Math.round(performance.now() - started)
    }
    done.value = true
    focusHeading()
  } catch {
    if (ticket === epoch) fail('UNAVAILABLE')
  } finally {
    if (ticket === epoch) busy.value = false
  }
}
async function locate(refId: string, event: MouseEvent): Promise<void> {
  if (busy.value || !answer.value || source.value) return
  const selectedSource = preview.value?.sources.find(item => item.ref === refId)
  if (!selectedSource) return fail('STALE')
  returnTo = event.currentTarget as HTMLElement
  const ticket = ++epoch
  busy.value = true
  try {
    const result = await window.bridge.qaLocate({ requestId: props.requestId, ref: refId })
    if (ticket !== epoch) return
    if (!result.ok) return fail('STALE')
    // 只在已复核的命中区间内定位，避免跳到正文中的另一处重复文字。
    const offset = result.bodyMd.slice(result.start, result.end).indexOf(selectedSource.text)
    if (offset < 0) return fail('STALE')
    const start = result.start + offset
    source.value = { ...result, start, end: start + selectedSource.text.length }
    await nextTick()
    if (ticket !== epoch) return
    highlight.value?.focus({ preventScroll: true })
    highlight.value?.scrollIntoView({ block: 'center' })
  } catch {
    if (ticket === epoch) fail('STALE')
  } finally {
    if (ticket === epoch) busy.value = false
  }
}

function back(): void {
  source.value = null
  void nextTick(() => returnTo?.focus())
}

function leave(): void {
  if (source.value) return back()
  discard()
  emit('cancel')
}
</script>

<template>
  <section class="send" @keydown.esc.stop="leave">
    <div class="head">
      <h4 data-test="qa-stage" ref="heading" tabindex="-1">{{ caption }}</h4>
      <button v-if="source" type="button" class="btn-ghost" data-test="qa-back" @click="back">返回回答</button>
      <button v-else type="button" class="btn-ghost" data-test="qa-cancel" @click="leave">
        {{ done ? '返回依据' : waiting ? '取消等待' : '取消' }}
      </button>
    </div>
    <article v-if="source" data-test="qa-source">
      <h4>{{ source.title || '（无标题）' }}</h4>
      <p class="original">{{ source.bodyMd.slice(0, source.start) }}<mark ref="highlight" tabindex="-1" data-test="qa-source-highlight">{{ source.bodyMd.slice(source.start, source.end) }}</mark>{{ source.bodyMd.slice(source.end) }}</p>
    </article>
    <div v-if="answer" v-show="!source" class="stack" data-test="qa-answer" aria-live="polite">
      <p class="notice">{{ question }}</p>
      <p v-if="answer.status === 'insufficient'" data-test="qa-insufficient">资料不足，无法根据所选片段回答这个问题。</p>
      <template v-else>
        <p v-for="(claim, index) in answer.claims" :key="index" data-test="qa-claim">{{ claim.text }}
          <button
            v-for="id in claim.refs" :key="id" type="button" class="btn-ghost citation"
            data-test="qa-ref" :data-ref="id" :disabled="busy" :aria-label="'查看原文 ' + id.slice(1)"
            @click="locate(id, $event)"
          >[{{ id.slice(1) }}]</button>
        </p>
        <p class="notice">点击编号核对原文。AI 回答可能有误。</p>
      </template>
      <div class="notice" data-test="qa-usage">
        <div>本次问答<span v-if="elapsedMs !== null"> · 耗时 {{ elapsedMs }} 毫秒</span></div>
        <template v-if="answer.usage">
          <div>合计 {{ answer.usage.total }} Token</div>
          <div>输入 {{ answer.usage.input }} · 输出 {{ answer.usage.output }}</div>
          <div v-if="answer.usage.cache">输入缓存命中 {{ answer.usage.cache.hit }} · 未命中 {{ answer.usage.cache.miss }}</div>
        </template>
        <div v-else>Token 用量未知</div>
      </div>
    </div>
    <p v-else-if="waiting" role="status" data-test="qa-waiting">正在请求 AI 服务，请勿重复发送。取消等待无法撤回已发送的内容，仍可能计费。</p>
    <p v-else-if="done" role="status" data-test="qa-simulated">已在本机模拟发送，未上传内容或生成回答。</p>
    <div v-else-if="preview" class="stack" data-test="qa-send-preview">
      <p class="notice" data-test="qa-preview-status">本机预览 · {{ preview.sources.length }} 个片段，确认后才会发送。</p>
      <dl>
        <dt>目标服务</dt>
        <dd data-test="qa-service">{{ preview.endpoint }}</dd>
        <dt>模型</dt>
        <dd data-test="qa-model">{{ preview.model }}</dd>
        <dt>问题</dt>
        <dd data-test="qa-send-question">{{ preview.question }}</dd>
      </dl>
      <p v-for="item in preview.sources" :key="item.ref" class="passage">
        <strong>[{{ item.ref }}]</strong> <span class="notice" data-test="qa-preview-match">{{ previewLabel(item.ref) }}</span>
        <span class="excerpt" data-test="qa-send-passage">{{ item.text }}</span>
      </p>
      <p class="notice">问题也可能包含隐私。确认后将把问题和以上片段发送到云端，无法撤回，可能产生费用。</p>
      <div class="actions">
        <button class="btn-ghost" type="button" data-test="qa-revise" :disabled="busy" @click="edit">调整片段</button>
        <button class="btn-primary" type="button" data-test="qa-confirm" :disabled="busy" @click="confirm">确认发送到云端</button>
      </div>
    </div>
    <template v-else>
      <p role="status" data-test="qa-count">已选 {{ selected.length }} / {{ rows.length }} 个片段</p>
      <p v-if="!selected.length" class="notice">请至少选择一个片段，再预览发送内容。</p>
      <p v-else class="notice">可取消勾选或截短片段，只保留连续原文。标题不会发送。</p>
      <div v-for="row in rows" :key="row.ref" class="choice">
        <label>
          <input v-model="row.included" data-test="qa-include" type="checkbox" :disabled="busy" />
          <span>[{{ row.ref }}] {{ row.title || '（无标题）' }}<span class="notice excerpt" data-test="qa-choice-match">{{ qaMatchLabel(row.match) }}</span></span>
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
        <p v-else class="unselected" data-test="qa-unselected">{{ row.text }}</p>
      </div>
      <p v-if="error" role="alert" data-test="qa-send-error">{{ error }}</p>
      <button type="button" data-test="qa-review" class="btn-primary" :disabled="busy || !valid" @click="review">
        {{ busy ? '正在本机核对…' : '预览发送内容' }}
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
.original { line-height: 1.8; margin-top: 8px; }
mark { color: var(--text); background: var(--accent-soft); font-weight: 600; }
.citation { color: var(--accent); padding: 0 4px; font-weight: 600; vertical-align: baseline; }
.excerpt { display: block; }
.unselected { font-size: var(--fs-sm); }
dd, .passage span, .unselected, .original { white-space: pre-wrap; }
.choice { gap: 6px; }
label { display: flex; align-items: baseline; gap: 6px; cursor: pointer; }
input { margin: 0; flex: none; }
textarea { resize: vertical; min-width: 0; }
[role="alert"] { color: var(--warn-fg); font-size: var(--fs-sm); }
</style>
