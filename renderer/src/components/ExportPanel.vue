<script setup lang="ts">
/**
 * 导出面板（S9）。
 *
 * ## 三种格式，两种风险等级
 *
 * - **Markdown / JSON**：明文落地。风险高，必须二次确认。
 * - **.vault**：自带密码加密。风险低，但仍然要用户设密码。
 *
 * 界面上这两种风险等级必须**看得出来**：明文格式的按钮旁写着「明文」，
 * 而且点击后要过一个确认步骤。用户点快一点就得到一份明文文件，是最容易出的事。
 *
 * ## 锁定状态必须提前说
 *
 * 如果保险库锁着，加密分支的内容导不出来。这个信息要在**点导出之前**告诉用户，
 * 而不是导出完成后才在一句话里提一句——那时用户已经拿到文件了。
 *
 * 但提示里**不写缺了多少条**（D51）：条数是可推算的敏感数量。
 */
import { computed, onMounted, ref, watch } from 'vue'
import type { SecurityLevel } from '@shared/domain'
import type { ExportScopePayload, ExportResult } from '@shared/ipc'
import NavIcon from './NavIcon.vue'
import SelectField, { type SelectOption } from './SelectField.vue'

const emit = defineEmits<{
  (event: 'changed'): void
}>()

const scopeKind = ref<'all' | 'role' | 'minSecurity'>('all')
const roleId = ref<string>('')
const minLevel = ref<SecurityLevel>('encrypted')

/* 三个下拉的选项（自绘，S14b）。密级用中文名，不用 shared/encrypted 这种内部词 */
const SCOPE_OPTIONS: SelectOption[] = [
  { value: 'all', label: '全部内容' },
  { value: 'role', label: '某个角色' },
  { value: 'minSecurity', label: '某个密级及以上' }
]

const MIN_LEVEL_OPTIONS: SelectOption[] = [
  { value: 'shared', label: '可展示及以上' },
  { value: 'encrypted', label: '加密及以上' },
  { value: 'strict', label: '仅严密' }
]

const roleOptions = computed<SelectOption[]>(() => roles.value.map((role) => ({ value: role.id, label: role.name })))

const roles = ref<{ id: string; name: string }[]>([])
const vaultLocked = ref(false)
const pendingCount = ref(0)

const format = ref<'markdown' | 'json' | 'vault' | 'phone'>('markdown')
const running = ref(false)
const result = ref<ExportResult | null>(null)
const error = ref<string | null>(null)

/** 明文格式的二次确认 */
const confirmOpen = ref(false)

/* 换格式时必须收掉确认框。
 * 否则会出现「已经选了加密包，红色的明文警告还挂着」——
 * 用户会以为加密包也是明文，或者误点「导出明文」（真踩到的 bug，
 * 只有实拍才看得见，断言完全测不到渲染层状态）。 */
watch(format, () => {
  confirmOpen.value = false
  error.value = null
  result.value = null
})
/** .vault 的包密码 */
const packagePassword = ref('')

const isPlaintext = computed(() => format.value !== 'vault')

const scope = computed<ExportScopePayload>(() => {
  switch (scopeKind.value) {
    case 'role':
      return { kind: 'role', roleId: roleId.value }
    case 'minSecurity':
      return { kind: 'minSecurity', level: minLevel.value }
    default:
      return { kind: 'all' }
  }
})

const scopeReady = computed(() => {
  if (scopeKind.value === 'role') return roleId.value !== ''
  return true
})

onMounted(async () => {
  const stats = await window.bridge.roleStats()
  const list = await window.bridge.listRoles()
  roles.value = list.map((r) => ({ id: r.id, name: r.name }))
  if (roles.value[0]) roleId.value = roles.value[0].id

  const vault = await window.bridge.vaultStatus()
  vaultLocked.value = vault.initialized && !vault.unlocked
  if (vault.unlocked) {
    try {
      pendingCount.value = (await window.bridge.vaultPendingMigration()).count
    } catch {
      pendingCount.value = 0
    }
  }
  void stats
})

function requestExport(): void {
  error.value = null
  result.value = null
  /* 手机只读包固定取「公开与可共享」的全部条目，不走导出范围（S25B）。 */
  if (format.value !== 'phone' && !scopeReady.value) {
    error.value = '请先选择要导出的角色。'
    return
  }
  /* 明文格式先过一次确认；.vault 直接走（它自带加密，风险低） */
  if (isPlaintext.value) {
    confirmOpen.value = true
    return
  }
  void doExport()
}

async function doExport(): Promise<void> {
  error.value = null
  running.value = true
  confirmOpen.value = false
  try {
    const res = await window.bridge.exportData({
      format: format.value,
      scope: format.value === 'phone' ? { kind: 'all' } : scope.value,
      packagePassword: format.value === 'vault' ? packagePassword.value : undefined
    })
    if (!res.ok) {
      error.value = res.message
      return
    }
    result.value = res
    packagePassword.value = ''
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '导出失败。'
  } finally {
    running.value = false
  }
}
</script>

<template>
  <div class="export">
    <div class="head">
      <NavIcon name="export" :size="20" class="glyph" />
      <h3>导出</h3>
    </div>

    <template v-if="format !== 'phone'">
      <!-- 锁定状态必须在点击之前说明 -->
      <p v-if="vaultLocked" class="warn-box">
        保险库处于<strong>锁定</strong>状态：加密分支的内容<strong>不会被导出</strong>。
        导出文件里会写明「这份导出不完整」。解锁后重新导出才能拿到完整内容。
      </p>
      <p v-else-if="pendingCount > 0" class="warn-box">
        还有 <strong>{{ pendingCount }}</strong> 条加密分支的内容是明文。
        建议先在保险库里完成迁移，再导出。
      </p>
    </template>

    <label v-if="format !== 'phone'" class="field">
      <span>导出范围</span>
      <SelectField v-model="scopeKind" :options="SCOPE_OPTIONS" ariaLabel="导出范围" />
    </label>

    <label v-if="format !== 'phone' && scopeKind === 'role'" class="field">
      <span>角色</span>
      <SelectField v-model="roleId" :options="roleOptions" placeholder="选一个角色" ariaLabel="角色" />
    </label>

    <label v-if="format !== 'phone' && scopeKind === 'minSecurity'" class="field">
      <span>最低密级</span>
      <SelectField v-model="minLevel" :options="MIN_LEVEL_OPTIONS" ariaLabel="最低密级" />
    </label>

    <div class="field">
      <span>格式</span>
      <div class="formats">
        <button
          :disabled="running"
          :aria-pressed="format === 'markdown'"
          :class="format === 'markdown' ? 'btn-secondary is-active' : 'btn-ghost'"
          @click="format = 'markdown'"
        >
          Markdown
          <em>明文</em>
        </button>
        <button
          :disabled="running"
          :aria-pressed="format === 'json'"
          :class="format === 'json' ? 'btn-secondary is-active' : 'btn-ghost'"
          @click="format = 'json'"
        >
          JSON
          <em>明文</em>
        </button>
        <button
          :disabled="running"
          :aria-pressed="format === 'vault'"
          :class="format === 'vault' ? 'btn-secondary is-active' : 'btn-ghost'"
          @click="format = 'vault'"
        >
          加密包
          <em>需密码</em>
        </button>
        <button
          :disabled="running"
          :aria-pressed="format === 'phone'"
          :class="format === 'phone' ? 'btn-secondary is-active' : 'btn-ghost'"
          data-test="export-format-phone"
          @click="format = 'phone'"
        >
          手机只读
          <em>明文</em>
        </button>
      </div>
    </div>

    <p class="lede">
      <template v-if="format === 'markdown'">
        Markdown 包：按角色 / 分支分组，可直接粘贴给 AI。
      </template>
      <template v-else-if="format === 'json'">
        JSON：含 schema 版本与完整性字段，供程序读取。
      </template>
      <template v-else-if="format === 'phone'">
        手机只读包仅含公开 / 可共享条目，不含附件，解锁后范围不变。
        用浏览器离线打开 HTML，更新时需重新导出。
      </template>
      <template v-else>
        加密包：整个文件用独立密码加密，可以安全地放到网盘或交给别人。
      </template>
    </p>

    <label v-if="format === 'vault'" class="field">
      <span>加密包密码（至少 8 位）</span>
      <input v-model="packagePassword" type="password" autocomplete="new-password" />
    </label>

    <!-- 明文格式的二次确认 -->
    <div v-if="confirmOpen" class="confirm-box">
      <p class="danger-lede">
        <template v-if="format === 'phone'">
          手机只读包是<strong>明文</strong>文件，不受保险库保护。任何拿到文件的人都能阅读，请勿公开分享。
        </template>
        <template v-else>
        你选的是<strong>明文</strong>格式。导出的文件<strong>不再受保险库保护</strong>——任何人都能直接打开。
        请勿放进网盘 / Git / 共享目录，用完及时删除。
        </template>
      </p>
      <div class="row">
        <button class="btn-danger" :disabled="running" @click="doExport">
          {{ running ? '正在导出…' : '我明白，导出明文' }}
        </button>
        <button class="btn-ghost" :disabled="running" @click="confirmOpen = false">取消</button>
      </div>
    </div>

    <button
      v-else
      class="btn-primary"
      :disabled="running || (format === 'vault' && packagePassword.length < 8)"
      @click="requestExport"
    >
      {{ running ? '正在导出…' : '导出' }}
    </button>

    <p v-if="error" class="error">{{ error }}</p>

    <!-- 结果 -->
    <div v-if="result" class="result">
      <p :class="result.complete ? 'ok-text' : 'warn-text'">
        {{ result.message }}
      </p>
      <p class="hint">文件：{{ result.path }}</p>
      <p v-if="!result.complete" class="error">
        <strong v-if="format !== 'phone'">这份导出不完整。</strong>{{ result.incompleteReason }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.export {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  overflow: auto;
}

.head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.head h3 {
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: 600;
}

.glyph {
  color: var(--muted);
}

.warn-box {
  margin: 0;
  padding: 8px 10px;
  font-size: var(--fs-sm);
  line-height: 1.7;
  color: var(--warn);
  border: 1px solid rgba(217, 140, 95, 0.4);
  border-radius: 4px;
  background: rgba(217, 140, 95, 0.07);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/* 输入框与下拉的外观统一由 base.css 的控件层决定（S14b），这里只管排布 */
.field > span {
  font-size: var(--fs-xs);
  letter-spacing: 0.06em;
  color: var(--dim);
}

.field :deep(.select-wrap) {
  width: 100%;
}

.formats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.formats .btn-ghost,
.formats .btn-secondary {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 4px;
}

.formats em {
  font-style: normal;
  font-size: var(--fs-xs);
  color: var(--dim);
}

.formats .is-active {
  background: var(--opt-on-bg);
  border-color: var(--accent-line);
  color: var(--text);
}

.formats .is-active em {
  color: var(--warn);
}

.lede {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: 1.7;
  color: var(--muted);
}

.confirm-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--danger-line);
  border-radius: 4px;
  background: var(--danger-bg);
}

.danger-lede {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: 1.8;
  color: var(--danger-fg);
}

.row {
  display: flex;
  gap: 8px;
}

.result {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.ok-text {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: 1.7;
  color: var(--ok);
}

.warn-text {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: 1.7;
  color: var(--warn);
}

.error {
  margin: 0;
  font-size: var(--fs-sm);
  line-height: 1.7;
  color: var(--danger-fg);
}

.hint {
  margin: 0;
  font-size: var(--fs-xs);
  line-height: 1.6;
  color: var(--muted);
  word-break: break-all;
}
</style>
