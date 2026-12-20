<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { APP_NAME } from '@shared/app-info'
import type { AppInfo } from '@shared/app-info'
import { DEEPSEEK_BASE, DEEPSEEK_FLASH, type AiProvider, type AiConnectionCode, type AiStatus, type SaveAiConfigPayload } from '@shared/ai'
import type { MirrorStatus } from '@shared/ipc'
import NavIcon from './NavIcon.vue'
import type { NavIconName } from '../lib/nav'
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
import { useTheme } from '../composables/useTheme'
import { VISIBLE_THEMES } from '../lib/themes'
import RestoreBackupPanel from './RestoreBackupPanel.vue'

const props = defineProps<{
  open: boolean
  info: AppInfo | null
  roleCount: number
  branchCount: number
  entryCount: number
  visibleOnly?: boolean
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
  baseUrl: DEEPSEEK_BASE,
  model: DEEPSEEK_FLASH,
  apiKey: ''
})
const savePending = ref(false)

/* 外观设置是全局的（useUiScale 里是模块级状态），设置面板只是一处入口 */
const { fontPx, iconPx, setFont, setIcon, reset: resetUiScale } = useUiScale()
const { theme, setTheme } = useTheme()

const PROVIDER_OPTIONS: SelectOption[] = [
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI 兼容' }
]

/**
 * 设置分类（#10）。
 *
 * 用户原话：「建议现在就做好模块的分类，不然以后功能多了就十分乱」。
 * 所以这里不是简单分三块，而是留好"以后往哪儿加"的位置：
 * - 外观：主题、字号和左栏图标
 * - AI：供应商 / 模型 / key
 * - 数据：真源库、只读镜像，将来加备份策略也放这里
 * - 关于：版本信息，不会长
 */
type CatKey = 'look' | 'ai' | 'data' | 'about'

const CATEGORIES: { key: CatKey; label: string; icon: NavIconName }[] = [
  { key: 'look', label: '外观', icon: 'memory' },
  { key: 'ai', label: 'AI', icon: 'ai' },
  { key: 'data', label: '数据', icon: 'vault' },
  { key: 'about', label: '关于', icon: 'panel' }
]

const activeCat = ref<CatKey>('look')

/* 每次打开都回到「外观」：设置面板最常被打开就是为了调字号 */
watch(
  () => props.open,
  (open) => {
    if (open) activeCat.value = 'look'
  }
)

watch(
  [() => props.open, () => props.aiStatus],
  ([open, status]) => {
    if (!open || !status) return
    ai.provider = status.provider
    ai.baseUrl = status.baseUrl
    ai.model = status.model
    ai.apiKey = ''
    savePending.value = false
  },
  { immediate: true }
)

const connectionText: Record<AiConnectionCode, string> = {
  ok: '连接成功，密钥有效，已找到当前模型。',
  auth: '密钥验证失败，请重新填写 API key 并保存。',
  forbidden: '服务拒绝访问，请检查账户权限。',
  model: '密钥验证通过，但模型列表中没有当前模型，请核对名称。',
  network: '无法连接 DeepSeek，请检查网络后重试。',
  timeout: '连接超时，请稍后重试。',
  rate: '请求过于频繁，请稍后重试。',
  service: '服务暂时不可用，请稍后重试。',
  invalid: '无法识别模型列表，请稍后重试。',
  busy: '上次测试尚未结束，请稍后再试。',
  stale: '配置已变化，请重新测试。',
  missing: '请先填写并保存 API key。',
  unreadable: '无法读取本机密钥，请检查安全存储或重新保存密钥。',
  unsupported: '目前仅支持测试 DeepSeek 官方接口。'
}
const checking = ref(false)
const connection = ref<AiConnectionCode | null>(null)
const testHint = computed(() => {
  const saved = props.aiStatus
  if (!saved || props.aiBusy) return '正在读取或保存配置…'
  if (savePending.value || ai.apiKey || ai.model !== saved.model || ai.baseUrl !== saved.baseUrl ||
      ai.provider !== saved.provider) return '请先保存更改，再测试连接。'
  if (saved.provider !== 'deepseek') return connectionText.unsupported
  if (!saved.encryptionAvailable) return connectionText.unreadable
  if (!saved.keyConfigured) return connectionText.missing
  return ''
})
let version = 0
watch([ai, activeCat, () => props.open, () => props.aiStatus, () => props.aiBusy], () => {
  version++
  connection.value = null
}, { flush: 'sync' })

async function checkConnection(): Promise<void> {
  if (checking.value || testHint.value) return
  const ticket = version
  checking.value = true
  connection.value = null
  try {
    const code = await window.bridge.testAiConnection()
    if (ticket === version) connection.value = code
  } catch {
    if (ticket === version) connection.value = 'service'
  } finally {
    checking.value = false
  }
}

function submit(): void {
  emit('save-ai', {
    provider: ai.provider,
    baseUrl: ai.baseUrl.trim(),
    model: ai.model.trim(),
    apiKey: ai.apiKey.trim() || undefined
  })
  ai.apiKey = ''
  savePending.value = true
}
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <section class="sheet" data-test="settings-sheet">
      <header class="sheet-head">
        <h2>设置</h2>
        <button type="button" class="ctl-btn x" title="关闭" aria-label="关闭" @click="emit('close')"><NavIcon name="close" :size="13" /></button>
      </header>

      <div class="sheet-body">
        <!--
          分类导航（#10）。原来 6 个分组平铺在一条长滚动里，功能一多就没法找。
          现在左边一列分类、右边只显示当前分类，加东西时只需要往对应分类里塞。
        -->
        <nav class="cats" role="tablist" aria-label="设置分类">
          <button
            v-for="cat in CATEGORIES"
            :key="cat.key"
            type="button"
            role="tab"
            class="cat"
            :class="{ on: activeCat === cat.key }"
            :aria-selected="activeCat === cat.key"
            :data-test="`cat-${cat.key}`"
            @click="activeCat = cat.key"
          >
            <NavIcon :name="cat.icon" :size="13" />
            <span>{{ cat.label }}</span>
          </button>
        </nav>

        <div class="pane">
          <!-- 外观 -->
          <template v-if="activeCat === 'look'">
            <div class="sub-label">主题</div>
            <div class="themes" role="radiogroup" aria-label="配色方案">
              <button
                v-for="item in VISIBLE_THEMES"
                :key="item.key"
                type="button"
                role="radio"
                class="theme-card"
                :class="{ on: theme === item.key }"
                :aria-checked="theme === item.key"
                :data-test="`theme-${item.key}`"
                :title="item.label"
                @click="setTheme(item.key)"
              >
                <span class="dots">
                  <i :style="{ background: item.swatch.base }" />
                  <i :style="{ background: item.swatch.surface }" />
                  <i :style="{ background: item.swatch.accent }" />
                </span>
                <span class="theme-name">{{ item.label }}</span>
              </button>
            </div>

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
              <button type="button" class="ctl-btn mini" @click="resetUiScale">恢复默认</button>
            </div>
            <!-- 只留"两者互不影响"这一条不显然的信息（de-slop 删除项：三句压成一句） -->
            <div class="note">
              字号是基准值；左栏图标单独调，两者互不影响。
            </div>
          </template>

          <!-- AI -->
          <template v-else-if="activeCat === 'ai'">
            <div class="ai-row">
              <label class="ai-field">
                <span>供应商</span>
                <SelectField v-model="ai.provider" :options="PROVIDER_OPTIONS" ariaLabel="AI 供应商" />
              </label>
              <label class="ai-field grow">
                <span>模型</span>
                <input v-model="ai.model" :placeholder="DEEPSEEK_FLASH" />
              </label>
            </div>
            <label class="ai-field">
              <span>接口地址</span>
              <input v-model="ai.baseUrl" :placeholder="DEEPSEEK_BASE" />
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
              <button type="button" class="btn-primary mini" :disabled="aiBusy" @click="submit">保存</button>
              <button type="button" class="ctl-btn mini" data-test="ai-test" :disabled="checking || !!testHint" @click="checkConnection">
                {{ checking ? '测试中…' : '测试连接' }}
              </button>
              <span class="note">仅查询模型列表，不发送笔记。</span>
            </div>
            <div class="note" data-test="ai-test-result" role="status" :class="{ ok: connection === 'ok' }">
              {{ testHint || (checking ? '正在连接 DeepSeek…' : connection ? connectionText[connection] : '密钥已加密保存在本机。') }}
            </div>
          </template>

          <!-- 数据：库位置 + 保险库 + 只读镜像 -->
          <template v-else-if="activeCat === 'data'">
            <div class="sub-label">真源库</div>
            <div class="value mono">{{ info?.databasePath ?? '数据库未连接' }}</div>
            <div class="note">所有记忆都存在这里，加密分支的密文也在同一个库。</div>

            <div class="sub-label">只读镜像</div>
            <div class="value mono">{{ mirrorStatus?.root ?? '尚未初始化' }}</div>
            <div class="note">
              明文分支导出为 Markdown + 附件；加密 / 严密分支只留占位说明，不写明文。
              明文分支里密级更高的条目同样只留占位。删除镜像不影响真源，下次同步会重建。
            </div>
            <div class="ai-actions">
              <button type="button" class="ctl-btn mini" :disabled="mirrorBusy" @click="emit('mirror-sync')">
                {{ mirrorBusy ? '同步中…' : '立即同步' }}
              </button>
              <button type="button" class="ctl-btn mini" :disabled="mirrorBusy" @click="emit('mirror-choose-root')">
                更换目录
              </button>
              <span class="note">
                {{
                  mirrorStatus?.lastSyncAt
                    ? `上次同步 ${new Date(mirrorStatus.lastSyncAt).toLocaleString('zh-CN', { hour12: false })} · 可见 ${mirrorStatus.result?.visibleEntries ?? 0} 条 / ${mirrorStatus.result?.filesWritten ?? 0} 个文件${mirrorStatus.result?.hasHidden ? '（有占位）' : ''}`
                    : '还没同步过'
                }}
              </span>
            </div>
            <RestoreBackupPanel />
          </template>

          <!-- 关于 -->
          <template v-else>
            <p class="about">
              {{ APP_NAME }} · 个人记忆管理系统。记忆随时间演化，结构化上下文可导出给 AI，
              敏感分支不上传云端。当前库：{{ roleCount }} 个角色 / {{ branchCount }} 个分支；当前分支 {{ visibleOnly ? '可见 ' : '' }}{{ entryCount }} 条。
            </p>
            <table class="kv">
              <tbody>
                <tr><td>应用</td><td class="mono">v{{ info?.version ?? '—' }}</td></tr>
                <tr><td>阶段</td><td class="mono">{{ info?.stage ?? '—' }}</td></tr>
                <tr><td>Electron</td><td class="mono">{{ info?.electron ?? '—' }}</td></tr>
                <tr><td>Chromium</td><td class="mono">{{ info?.chrome ?? '—' }}</td></tr>
                <tr><td>Node</td><td class="mono">{{ info?.node ?? '—' }}</td></tr>
                <tr><td>平台</td><td class="mono">{{ info?.platform ?? '—' }}</td></tr>
              </tbody>
            </table>
          </template>
        </div>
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
  width: min(720px, 94vw);
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  overflow: hidden;
}

/*
 * 分类导航 + 内容两栏（#10）。
 * 左边固定 132px、右边自适应：分类名都很短，给再宽也是浪费；
 * 右边要放表单，宽度得跟着窗口走。
 */
.sheet-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.cats {
  flex: 0 0 132px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 8px;
  border-right: 1px solid var(--line);
  background: var(--panel-2);
}

.cat {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 10px;
  border-radius: var(--ctl-radius);
  color: var(--muted);
  font-size: var(--fs-md);
  text-align: left;
  transition: background 120ms, color 120ms;
}

.cat:hover {
  background: var(--ctl-bg-hover);
  color: var(--text);
}

.cat.on {
  color: var(--accent);
  background: var(--opt-on-bg);
}

.pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 18px 20px;
}

/* 数据分类里的小标题（真源库 / 只读镜像） */
.sub-label {
  font-size: var(--fs-xs);
  letter-spacing: 0.08em;
  color: var(--dim);
  margin-top: 4px;
}

/* 主题色块依次代表页面底色、面板底色和强调色。 */
.themes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.theme-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--line-strong);
  border-radius: var(--ctl-radius);
  background: var(--ctl-bg);
  color: var(--muted);
  font-size: var(--fs-sm);
  transition: border-color 120ms, background 120ms;
}

.theme-card:hover {
  background: var(--ctl-bg-hover);
  color: var(--text);
}

.theme-card.on {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--opt-on-bg);
}

.dots {
  display: flex;
  gap: 3px;
}

.dots i {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1px solid var(--line-strong);
  display: block;
}

.theme-name {
  white-space: nowrap;
}

.sub-label:first-child {
  margin-top: 0;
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
  height: 30px;
  font-size: var(--fs-sm);
  padding: 0 12px;
}

.ctl-btn.mini {
  border-color: var(--line-strong);
}

.mini:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.note.ok {
  color: var(--ok);
}
</style>
