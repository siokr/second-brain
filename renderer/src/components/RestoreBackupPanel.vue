<script setup lang="ts">
import { computed, ref } from 'vue'
import type { RestorePackagePreview, RestoreRunOutcome } from '@shared/backup-restore'

const preview = ref<RestorePackagePreview | null>(null)
const parentDir = ref('')
const targetName = ref('')
const password = ref('')
const recoveryText = ref('')
const keyKind = ref<'password' | 'recovery'>('password')
const busy = ref(false)
const error = ref<string | null>(null)
const result = ref<Extract<RestoreRunOutcome, { ok: true }> | null>(null)

const targetPreview = computed(() => {
  if (!parentDir.value || !targetName.value.trim()) return '尚未选择'
  return `${parentDir.value.replace(/[\\/]+$/, '')}\\${targetName.value.trim()}`
})
const credentialReady = computed(() => keyKind.value === 'password' ? password.value.trim().length >= 8 : recoveryText.value.trim().length > 0)
const canRun = computed(() => Boolean(preview.value && parentDir.value && targetName.value.trim() && credentialReady.value && !busy.value && !result.value))

function clearCredentials(): void {
  password.value = ''
  recoveryText.value = ''
}

function selectKey(kind: 'password' | 'recovery'): void {
  if (!preview.value?.header.keySlots.includes(kind) || keyKind.value === kind) return
  clearCredentials()
  keyKind.value = kind
}

function defaultTargetName(at: number): string {
  const date = new Date(at)
  const part = (value: number) => String(value).padStart(2, '0')
  return `second-brain-restored-${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}`
}

function formatWhen(at: number): string {
  return new Date(at).toLocaleString('zh-CN', { hour12: false })
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function choosePackage(): Promise<void> {
  error.value = null
  result.value = null
  try {
    const picked = await window.bridge.backupRestorePickPackage()
    if (!picked) return
    parentDir.value = ''
    clearCredentials()
    preview.value = picked
    keyKind.value = picked.header.keySlots.includes('password') ? 'password' : 'recovery'
    targetName.value = defaultTargetName(picked.header.at)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '无法读取备份包。'
  }
}

async function chooseParent(): Promise<void> {
  error.value = null
  if (!preview.value) {
    error.value = '请先选择备份包。'
    return
  }
  try {
    const picked = await window.bridge.backupRestorePickParent(preview.value.selectionToken)
    if (picked) parentDir.value = picked.parentDir
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '无法选择恢复位置。'
  }
}

async function restore(): Promise<void> {
  if (!preview.value || !canRun.value) return
  busy.value = true
  error.value = null
  result.value = null
  try {
    const outcome = await window.bridge.backupRestoreRun({
      selectionToken: preview.value.selectionToken,
      targetName: targetName.value,
      key: { kind: keyKind.value, value: keyKind.value === 'password' ? password.value : recoveryText.value }
    })
    if (!outcome.ok) {
      error.value = `${outcome.message} ${outcome.hint}`
      return
    }
    result.value = outcome
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '隔离恢复失败。'
  } finally {
    clearCredentials()
    busy.value = false
  }
}
</script>

<template>
  <section class="restore" data-test="backup-restore-panel">
    <div class="sub-label">灾难恢复</div>
    <p class="note">把加密备份验证并恢复到一个全新目录。不会覆盖当前记忆库，也不会自动切换到恢复库。</p>
    <p class="note" data-test="restore-key-note">选择备份后，可使用包内已绑定的备份密码或恢复码；凭据只用于本次验证，不会保存。</p>

    <div class="picker-row">
      <button type="button" class="ctl-btn mini" :disabled="busy" data-test="restore-pick-package" @click="choosePackage">选择 .sbbak</button>
      <span class="path mono">{{ preview?.fileName ?? '尚未选择备份包' }}</span>
    </div>

    <div v-if="preview" class="summary" data-test="restore-summary">
      <dl>
        <div><dt>备份时间</dt><dd>{{ formatWhen(preview.header.at) }}</dd></div>
        <div><dt>版本</dt><dd>App {{ preview.header.appVersion }} · Schema v{{ preview.header.schemaVersion }}</dd></div>
        <div><dt>数据库</dt><dd>{{ formatBytes(preview.header.databaseBytes) }}</dd></div>
        <div data-test="restore-attachment-preview"><dt>附件（未认证）</dt><dd>{{ preview.header.attachmentCount }} 个 · {{ formatBytes(preview.header.attachmentBytes) }}</dd></div>
        <div><dt>保险库</dt><dd>{{ preview.header.hasVaultMeta ? '包含 vault.json' : '不包含' }}</dd></div>
        <div><dt>恢复钥匙</dt><dd>{{ preview.header.keySlots.map(slot => slot === 'password' ? '备份密码' : '恢复码').join(' / ') }}</dd></div>
      </dl>
      <p class="preview-note" data-test="restore-preview-warning">附件摘要来自尚未认证的外层包头，以恢复时解密校验的结果为准。{{ preview.header.attachmentCount === 0 ? '旧包或无附件的包显示 0 个。' : '' }}</p>
      <div class="counts" aria-label="备份逐表记录数">
        <span v-for="item in preview.header.counts" :key="item.table"><b>{{ item.table }}</b> {{ item.count }}</span>
      </div>
    </div>

    <div class="picker-row">
      <button type="button" class="ctl-btn mini" :disabled="busy" data-test="restore-pick-parent" @click="chooseParent">选择恢复位置</button>
      <span class="path mono">{{ parentDir || '尚未选择父目录' }}</span>
    </div>
    <label class="field">
      <span>新目录名</span>
      <input v-model="targetName" :disabled="busy" autocomplete="off" data-test="restore-target-name" />
    </label>
    <div v-if="preview && preview.header.keySlots.length > 1" class="key-switch" role="group" aria-label="恢复钥匙">
      <button v-if="preview.header.keySlots.includes('password')" type="button" class="ctl-btn mini" :aria-pressed="keyKind === 'password'" :disabled="busy" data-test="restore-key-password" @click="selectKey('password')">备份密码</button>
      <button v-if="preview.header.keySlots.includes('recovery')" type="button" class="ctl-btn mini" :aria-pressed="keyKind === 'recovery'" :disabled="busy" data-test="restore-key-recovery" @click="selectKey('recovery')">恢复码</button>
    </div>
    <label v-if="preview && keyKind === 'password'" class="field">
      <span>备份密码</span>
      <input v-model="password" :disabled="busy" type="password" autocomplete="off" placeholder="至少 8 位" data-test="restore-password" />
    </label>
    <label v-else-if="preview" class="field">
      <span>恢复码</span>
      <textarea v-model="recoveryText" :disabled="busy" autocomplete="off" rows="3" placeholder="粘贴纸上保存的 12 个词" data-test="restore-recovery-code"></textarea>
      <small>格式与校验位会在本机主进程验证，不会保存。</small>
    </label>

    <div class="confirm" data-test="restore-confirmation">
      <strong>恢复目标</strong>
      <span class="mono">{{ targetPreview }}</span>
      <span>只会新建此目录；不会覆盖、合并或切换当前记忆库。验证通过的附件会恢复到隔离目录。</span>
    </div>
    <button type="button" class="btn-primary mini run" :disabled="!canRun" data-test="restore-run" @click="restore">
      {{ busy ? '正在验证并恢复…' : '确认隔离恢复' }}
    </button>

    <p v-if="error" class="error" role="alert" data-test="restore-error">{{ error }}</p>
    <div v-if="result" class="success" role="status" data-test="restore-success">
      <strong>恢复完成并通过验证</strong>
      <span class="mono">数据库：{{ result.databasePath }}</span>
      <span v-if="result.vaultMetaPath" class="mono">保险库：{{ result.vaultMetaPath }}</span>
      <span data-test="restore-attachment-result">附件：{{ result.attachmentCount }} 个 · {{ formatBytes(result.attachmentBytes) }}（已认证）</span>
      <span v-if="result.attachmentsRootPath" class="mono" data-test="restore-attachment-root">隔离附件目录：{{ result.attachmentsRootPath }}</span>
      <span v-else data-test="restore-attachment-root">0 个附件，无附件目录。</span>
      <span class="mono">完成标记：{{ result.completionMarkerPath }}</span>
      <span>应用仍在使用原来的记忆库。</span>
    </div>
  </section>
</template>

<style scoped>
.restore{display:flex;flex-direction:column;gap:8px;padding-top:12px;margin-top:4px;border-top:1px solid var(--line)}
.sub-label{font-size:var(--fs-xs);letter-spacing:.08em;color:var(--dim)}
.note,.path{font-size:var(--fs-sm);line-height:1.6;color:var(--dim)}
.note{margin:0}.path{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mono{font-family:var(--font-mono)}
.picker-row{display:flex;align-items:center;gap:10px}.picker-row button{flex:0 0 auto}
.summary{padding:10px;border:1px solid var(--line);background:var(--panel-2)}
.summary dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:0}.summary dl div{min-width:0}.summary dt{font-size:var(--fs-xs);color:var(--dim)}.summary dd{margin:2px 0 0;font-size:var(--fs-sm);color:var(--text)}
.preview-note{margin:8px 0 0;font-size:var(--fs-xs);line-height:1.5;color:var(--dim)}
.counts{display:flex;flex-wrap:wrap;gap:5px;margin-top:9px}.counts span{padding:3px 6px;border:1px solid var(--line);font-size:var(--fs-xs);color:var(--muted)}.counts b{font-weight:500;color:var(--text)}
.field{display:flex;flex-direction:column;gap:3px;font-size:var(--fs-xs);color:var(--dim)}.field input{width:100%}
.field textarea{width:100%;min-height:64px;resize:vertical}.field small{line-height:1.45;color:var(--dim)}
.key-switch{display:flex;gap:6px}.key-switch [aria-pressed="true"]{border-color:var(--accent);color:var(--text);background:var(--panel-2)}
.confirm,.success{display:flex;flex-direction:column;gap:4px;padding:9px 10px;border:1px solid var(--line);background:var(--panel-2);font-size:var(--fs-xs);line-height:1.55;color:var(--muted)}
.confirm strong,.success strong{font-size:var(--fs-sm);color:var(--text)}.success{border-color:var(--ok);background:var(--ok-bg)}.success strong{color:var(--ok)}
.confirm .mono,.success .mono{overflow-wrap:anywhere}
.run{align-self:flex-start}.mini{height:30px;padding:0 12px;font-size:var(--fs-sm)}.error{margin:0;color:var(--danger);font-size:var(--fs-sm)}
</style>
