<script setup lang="ts">
/** 加密备份入口。只展示主进程返回的包路径，不接触包内容。 */
import { onMounted, ref } from 'vue'
import type { BackupConfigView, BackupEntryView } from '@shared/ipc'

const backup = ref({
  config: null as BackupConfigView | null,
  list: [] as BackupEntryView[],
  password: '',
  running: false,
  error: null as string | null,
  result: null as null | { ok: boolean; message: string; verifyOk: boolean; file: string | null }
})

async function refresh(): Promise<void> {
  try {
    const status = await window.bridge.backupStatus()
    backup.value.config = status.config
    backup.value.list = status.backups
  } catch {
    backup.value.config = null
    backup.value.list = []
  }
}

function formatWhen(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function doSetBackupPassword(): Promise<void> {
  backup.value.error = null
  backup.value.result = null
  try {
    const result = await window.bridge.backupSetPassword(backup.value.password)
    if (!result.ok) {
      backup.value.error = result.message
      return
    }
    backup.value.config = result.config
    backup.value.password = ''
    backup.value.result = { ok: true, message: '备份密码已保存。', verifyOk: true, file: null }
  } catch (error) {
    backup.value.error = error instanceof Error ? error.message : '保存备份密码失败。'
  }
}

async function doBackupNow(): Promise<void> {
  backup.value.error = null
  backup.value.result = null
  backup.value.running = true
  try {
    const result = await window.bridge.backupRun()
    if (!result.ok) {
      backup.value.error = result.message
      return
    }
    backup.value.result = {
      ok: result.verifyOk,
      message: result.message,
      verifyOk: result.verifyOk,
      file: result.file
    }
    await refresh()
  } catch (error) {
    backup.value.error = error instanceof Error ? error.message : '备份失败。'
  } finally {
    backup.value.running = false
  }
}

onMounted(refresh)
</script>

<template>
  <section class="migrate">
    <h4>加密备份</h4>

    <dl class="facts">
      <div>
        <dt>上次备份</dt>
        <dd v-if="backup.config?.lastBackupAt">{{ formatWhen(backup.config.lastBackupAt) }}</dd>
        <dd v-else class="dim">从未备份</dd>
      </div>
      <div>
        <dt>保留份数</dt>
        <dd>{{ backup.config?.keep ?? 7 }}</dd>
      </div>
    </dl>

    <p v-if="backup.config && !backup.config.hasPassword" class="lede">
      定时备份<strong>需要先设一个备份密码</strong>——它无人值守运行，必须有密码才能打包。
      密码用系统安全存储加密后保存在本机，换机器需要重设。
    </p>
    <p v-else class="lede">
      每天 <strong>{{ backup.config?.hour ?? 3 }}:00</strong> 备份一次；退出应用时如果当天还没备份，会补一次。
      备份包含数据库和<b>保险库配置</b>——没有后者，加密分支的内容永远解不开。
    </p>

    <label class="field">
      <span>{{ backup.config?.hasPassword ? '更换备份密码' : '设置备份密码（至少 8 位）' }}</span>
      <input v-model="backup.password" type="password" autocomplete="new-password" data-test="backup-password" />
    </label>
    <div class="row">
      <button class="btn-secondary" :disabled="backup.password.length < 8 || backup.running" data-test="backup-save-password" @click="doSetBackupPassword">
        保存密码
      </button>
      <button class="btn-primary" :disabled="backup.running" data-test="backup-run" @click="doBackupNow">
        {{ backup.running ? '正在备份…' : '立即备份' }}
      </button>
    </div>

    <p v-if="backup.error" class="error">{{ backup.error }}</p>
    <p v-if="backup.result" :class="backup.result.ok ? 'ok-text' : 'error'">{{ backup.result.message }}</p>
    <div v-if="backup.result?.file" class="backup-location" data-test="backup-result-path">
      <span>本次备份文件</span>
      <code>{{ backup.result.file }}</code>
    </div>
    <p v-if="backup.result && !backup.result.verifyOk" class="error">
      <strong>这份备份没有通过验证</strong>，不要依赖它。
    </p>

    <p v-if="backup.config?.lastError" class="error">上次备份失败：{{ backup.config.lastError }}</p>
    <p v-if="backup.list.length > 0" class="hint">
      已有 {{ backup.list.length }} 份备份，最新一份 {{ formatWhen(backup.list[0]?.at ?? 0) }}。
    </p>
    <div v-if="backup.list[0]" class="backup-location" data-test="backup-latest-path">
      <span>最新可识别备份包 · 包头可读不代表已验证可还原</span>
      <code>{{ backup.list[0].file }}</code>
    </div>
  </section>
</template>

<style scoped>
.migrate { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); }
.migrate h4 { margin: 0; font-size: var(--fs-sm); font-weight: 600; color: var(--text); }
.facts { display: flex; gap: 22px; margin: 0; }
.facts dt { font-size: var(--fs-xs); color: var(--dim); margin-bottom: 2px; }
.facts dd { margin: 0; font-family: var(--font-mono); font-size: var(--fs-lg); color: var(--text); }
.facts dd.dim { color: var(--dim); }
.lede { margin: 0; font-size: var(--fs-sm); line-height: 1.7; color: var(--muted); }
.field { display: flex; flex-direction: column; gap: 4px; }
.field > span { font-size: var(--fs-xs); letter-spacing: 0.06em; color: var(--dim); }
.field input { background: var(--panel-2); border: 1px solid var(--line); border-radius: 4px; color: var(--text); font: inherit; font-size: var(--fs-md); padding: 6px 8px; }
.field input:focus { outline: none; border-color: var(--accent); }
.row { display: flex; gap: 8px; }
.error { margin: 0; font-size: var(--fs-sm); color: var(--danger); }
.hint { margin: 0; font-size: var(--fs-xs); line-height: 1.6; color: var(--muted); }
.ok-text { margin: 0; font-size: var(--fs-sm); line-height: 1.7; color: var(--ok); }
.backup-location { min-width: 0; padding: 8px; border: 1px solid var(--line); border-radius: 4px; background: var(--panel-2); font-size: var(--fs-xs); color: var(--muted); }
.backup-location code { display: block; margin-top: 4px; color: var(--text); font-family: var(--font-mono); user-select: text; overflow-wrap: anywhere; }
</style>
