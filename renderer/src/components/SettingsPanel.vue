<script setup lang="ts">
import { APP_NAME } from '@shared/app-info'
import type { AppInfo } from '@shared/app-info'

const props = defineProps<{
  open: boolean
  info: AppInfo | null
  roleCount: number
  branchCount: number
  entryCount: number
}>()

const emit = defineEmits<{
  (event: 'close'): void
}>()

void props
</script>

<template>
  <div v-if="open" class="overlay" @click.self="emit('close')">
    <section class="sheet">
      <header class="sheet-head">
        <h2>设置</h2>
        <button type="button" class="x" @click="emit('close')">✕</button>
      </header>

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
          敏感分支不上传云端。当前库：{{ roleCount }} 个角色 / {{ branchCount }} 个分支 / {{ entryCount }} 条目。
        </p>
      </div>

      <div class="group">
        <div class="label">API key</div>
        <input class="key-input" disabled placeholder="S6 接上 AI 回填后在这里填，密钥只存本地加密配置" />
        <div class="note">占位：正式实现见决策 D13（云端为主、敏感分支降级）与 D20（先明文跑通再加密）。</div>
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
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  font-weight: 600;
}

.x {
  color: var(--dim);
  font-size: 12px;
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
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--dim);
}

.value {
  font-size: 12px;
  color: var(--text);
  word-break: break-all;
}

.mono {
  font-family: var(--font-mono);
}

.note {
  font-size: 11px;
  color: var(--dim);
  line-height: 1.6;
}

.kv {
  border-collapse: collapse;
  font-size: 12px;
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
  font-size: 12px;
  color: var(--muted);
  line-height: 1.7;
}

.key-input {
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--dim);
  font-size: 11px;
  padding: 6px 8px;
  outline: none;
}
</style>
