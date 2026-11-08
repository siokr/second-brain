<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { APP_NAME } from '@shared/app-info'
import type { AppInfo } from '@shared/app-info'
import type { AiProvider, AiStatus, SaveAiConfigPayload } from '@shared/ai'
import type { MirrorStatus } from '@shared/ipc'
import NavIcon from './NavIcon.vue'
import NumberCombo from './NumberCombo.vue'
import SelectField, { type SelectOption } from './SelectField.vue'
import {
  FONT_MAX,
  FONT_MIN,
  FONT_PRESETS,
  ICON_MAX,
  ICON_MIN,
  ICON_PRESETS,
  useUiScale
} from '../composables/useUiScale'

const props = defineProps<{
  open: boolean
  info: AppInfo | null
  roleCount: number
  branchCount: number
  entryCount: number
  aiStatus: AiStatus | null
  aiBusy: boolean
  mirrorStatus: MirrorStatus | null
  mirrorBusy: boolean
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'save-ai', payload: SaveAiConfigPayload): void
  (event: 'mirror-sync'): void
  (event: 'mirror-choose-root'): void
}>()

const ai = reactive({
  provider: 'deepseek' as AiProvider,
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  apiKey: ''
})
const keySavedHint = ref(false)

/* 外观设置是全局的（useUiScale 里是模块级状态），设置面板只是一处入口 */
const { fontPx, iconPx, setFont, setIcon, reset: resetUiScale } = useUiScale()

const PROVIDER_OPTIONS: SelectOption[] = [
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI 兼容' }
]

watch(
  [() => props.open, () => props.aiStatus],
  ([open, status]) => {
    if (!open || !status) return
    ai.provider = status.provider
    ai.baseUrl = status.baseUrl
    ai.model = status.model
    ai.apiKey = ''
    keySavedHint.value = false
  },
  { immediate: true }
)

function submit(): void {
  emit('save-ai', {
    provider: ai.provider,
    baseUrl: ai.baseUrl.trim(),
    model: ai.model.trim(),
    apiKey: ai.apiKey.trim() || undefined
  })
  ai.apiKey = ''
  keySavedHint.value = true
}
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <section class="sheet">
      <header class="sheet-head">
        <h2>设置</h2>
        <button type="button" class="x" title="关闭" aria-label="关闭" @click="emit('close')"><NavIcon name="close" :size="13" /></button>
      </header>

      <div class="group">
        <div class="label">外观</div>
        <div class="ai-row">
          <label class="ai-field">
            <span>字号</span>
            <NumberCombo
              :model-value="fontPx"
              :min="FONT_MIN"
              :max="FONT_MAX"
              :presets="FONT_PRESETS"
              ariaLabel="字号"
              @update:model-value="setFont"
            />
          </label>
          <label class="ai-field">
            <span>左栏图标</span>
            <NumberCombo
              :model-value="iconPx"
              :min="ICON_MIN"
              :max="ICON_MAX"
              :presets="ICON_PRESETS"
              ariaLabel="左栏图标大小"
              @update:model-value="setIcon"
            />
          </label>
          <button type="button" class="mini" @click="resetUiScale">恢复默认</button>
        </div>
        <div class="note">
          字号是基准值，整套界面的文字按它等比缩放；左栏图标单独调，两者互不影响。
          设置为 {{ fontPx }}px 时，正文约 {{ fontPx }}px、注释约 {{ Math.round(fontPx * 0.846) }}px。
        </div>
      </div>

      <div class="group">
        <div class="label">保险库</div>
        <div class="value mono">{{ info?.databasePath ?? '数据库未连接' }}</div>
        <div class="note">真源库位置。加密在 S8 接上后，这里会显示保险库的锁定状态。</div>
      </div>

      <div class="group">
        <div class="label">版本</div>
        <table class="kv">
          <tr><td>应用</td><td class="mono">v{{ info?.version ?? '—' }}</td></tr>
          <tr><td>阶段</td><td class="mono">{{ info?.stage ?? '—' }}</td></tr>
          <tr><td>Electron</td><td class="mono">{{ info?.electron ?? '—' }}</td></tr>
          <tr><td>Chromium</td><td class="mono">{{ info?.chrome ?? '—' }}</td></tr>
          <tr><td>Node</td><td class="mono">{{ info?.node ?? '—' }}</td></tr>
          <tr><td>平台</td><td class="mono">{{ info?.platform ?? '—' }}</td></tr>
        </table>
      </div>

      <div class="group">
        <div class="label">关于</div>
        <p class="about">
          {{ APP_NAME }} · 个人记忆管理系统。记忆随时间演化，结构化上下文可导出给 AI，
          敏感分支不上传云端。当前库：{{ roleCount }} 个角色 / {{ branchCount }} 个分支；当前分支 {{ entryCount }} 条。
        </p>
      </div>

      <div class="group">
        <div class="label">只读镜像（S5）</div>
        <div class="value mono">{{ mirrorStatus?.root ?? '尚未初始化' }}</div>
        <div class="note">
          明文分支导出为 Markdown + 附件；加密 / 严密分支只留占位说明，不写明文。
          删除镜像不影响真源，下次同步会重建。
        </div>
        <div class="ai-actions">
          <button type="button" class="mini" :disabled="mirrorBusy" @click="emit('mirror-sync')">
            {{ mirrorBusy ? '同步中…' : '立即同步' }}
          </button>
          <button type="button" class="mini" :disabled="mirrorBusy" @click="emit('mirror-choose-root')">
            更换目录
          </button>
          <span class="note">
            {{
              mirrorStatus?.lastSyncAt
                ? `上次同步 ${new Date(mirrorStatus.lastSyncAt).toLocaleString('zh-CN', { hour12: false })} · ${mirrorStatus.result?.entries ?? 0} 条 / ${mirrorStatus.result?.filesWritten ?? 0} 个文件`
                : '还没同步过'
            }}
          </span>
        </div>
      </div>

      <div class="group">
        <div class="label">AI（S6）</div>
        <div class="ai-row">
          <label class="ai-field">
            <span>供应商</span>
            <SelectField v-model="ai.provider" :options="PROVIDER_OPTIONS" ariaLabel="AI 供应商" />
          </label>
          <label class="ai-field grow">
            <span>模型</span>
            <input v-model="ai.model" placeholder="deepseek-chat" />
          </label>
        </div>
        <label class="ai-field">
          <span>接口地址</span>
          <input v-model="ai.baseUrl" placeholder="https://api.deepseek.com" />
        </label>
        <label class="ai-field">
          <span>API key</span>
          <input
            v-model="ai.apiKey"
            type="password"
            autocomplete="off"
            :placeholder="aiStatus?.keyConfigured ? '已保存（留空表示不修改）' : '粘贴你的 key'"
          />
        </label>
        <div class="ai-actions">
          <button type="button" class="mini primary" :disabled="aiBusy" @click="submit">保存</button>
          <span class="note">
            {{
              aiStatus?.encryptionAvailable === false
                ? '本机安全存储不可用，无法保存 key'
                : aiStatus?.keyConfigured
                  ? 'key 已加密保存在本地'
                  : 'key 只存在本机加密配置里，不进数据库、不进日志'
            }}
          </span>
        </div>
        <div v-if="keySavedHint" class="note ok">已保存</div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(6, 8, 10, 0.62);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 40;
}

.sheet {
  width: min(560px, 92vw);
  max-height: 86vh;
  overflow: auto;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  padding: 0 0 18px;
}

.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--line);
}

.sheet-head h2 {
  font-size: var(--fs-md);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  font-weight: 600;
}

.x {
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border-radius: var(--ctl-radius);
  color: var(--muted);
}

.x:hover {
  color: var(--text);
}

.group {
  padding: 14px 16px 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.label {
  font-size: var(--fs-xs);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--dim);
}

.value {
  font-size: var(--fs-md);
  color: var(--text);
  word-break: break-all;
}

.mono {
  font-family: var(--font-mono);
}

.note {
  font-size: var(--fs-sm);
  color: var(--dim);
  line-height: 1.6;
}

.kv {
  border-collapse: collapse;
  font-size: var(--fs-md);
}

.kv td {
  padding: 2px 0;
  color: var(--muted);
}

.kv td:first-child {
  width: 90px;
  color: var(--dim);
}

.about {
  font-size: var(--fs-md);
  color: var(--muted);
  line-height: 1.7;
}

.key-input {
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--dim);
  font-size: var(--fs-sm);
  padding: 6px 8px;
  outline: none;
}

.ai-row {
  display: flex;
  gap: 8px;
  /*
   * 默认的 stretch 会把旁边的按钮拉到和"标签+控件"一样高，
   * 于是「恢复默认」看起来是个很高的方块（用户指出的问题）。
   * 让按钮自己贴到底边、和控件同高。
   */
  align-items: flex-end;
}

/* 输入框 / 下拉 / 数字框的外观统一由 base.css 的控件层决定（S14b），这里只管排布 */
.ai-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: var(--fs-xs);
  color: var(--dim);
}

.ai-field.grow {
  flex: 1;
}

.ai-field :deep(.select-wrap) {
  width: 100%;
}

.ai-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* 与控件同高（输入框 6px padding + 12px 字 ≈ 30px），否则按钮会显得又高又空 */
.mini {
  display: inline-flex;
  align-items: center;
  height: 30px;
  font-size: var(--fs-sm);
  padding: 0 12px;
  border-radius: var(--ctl-radius);
  border: 1px solid var(--line-strong);
  color: var(--muted);
}

.mini.primary {
  background: rgba(216, 166, 87, 0.14);
  border-color: rgba(216, 166, 87, 0.5);
  color: var(--accent);
}

.mini:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.note.ok {
  color: var(--ok);
}
</style>
