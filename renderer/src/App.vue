<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { APP_NAME, APP_STAGE, type AppInfo } from '@shared/app-info'

const info = ref<AppInfo | null>(null)
const error = ref<string | null>(null)
const checkedAt = ref('')

const runtime = computed(() => [
  { label: 'Electron', value: info.value?.electron ?? '—' },
  { label: 'Chromium', value: info.value?.chrome ?? '—' },
  { label: 'Node', value: info.value?.node ?? '—' },
  { label: '平台', value: info.value?.platform ?? '—' },
  { label: '版本', value: info.value ? `v${info.value.version}` : '—' },
  { label: '模式', value: info.value ? (info.value.isDev ? 'dev' : 'packaged') : '—' }
])

const checks = [
  '主进程 + 渲染进程分离，单实例锁已开启',
  'contextIsolation 开启，Node 能力不直连页面',
  'IPC 通道名集中登记在 shared/，两端共用一套类型',
  'TypeScript 双端类型检查（tsc + vue-tsc）',
  '目录约定：main / preload / renderer / shared'
]

async function loadInfo(): Promise<void> {
  try {
    info.value = await window.bridge.getAppInfo()
    checkedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    error.value = null
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

onMounted(loadInfo)
</script>

<template>
  <main class="shell">
    <header class="head">
      <span class="stage">{{ APP_STAGE }}</span>
      <h1>{{ APP_NAME }}</h1>
      <p class="tagline">随时间演化的记忆 · 给 AI 的个人上下文 · 关系可视化</p>
    </header>

    <section class="grid">
      <div class="card">
        <h2>运行环境 <span class="via">via IPC</span></h2>
        <dl class="meta">
          <div v-for="row in runtime" :key="row.label" class="meta-row">
            <dt>{{ row.label }}</dt>
            <dd>{{ row.value }}</dd>
          </div>
        </dl>
        <div class="card-foot">
          <button type="button" class="btn" @click="loadInfo">重新读取</button>
          <span v-if="checkedAt" class="stamp">上次读取 {{ checkedAt }}</span>
        </div>
      </div>

      <div class="card">
        <h2>S0 验收项</h2>
        <ul class="checks">
          <li v-for="item in checks" :key="item">
            <span class="tick">✓</span>
            <span>{{ item }}</span>
          </li>
        </ul>
      </div>
    </section>

    <p v-if="error" class="error">IPC 调用失败：{{ error }}</p>

    <footer class="foot">
      <span class="next">下一片</span>
      <span>S1 数据模型与仓储层 —— role / branch / entry / ref / template / attachment / weight_stat，带 schema_version 迁移与可插拔加密接口</span>
    </footer>
  </main>
</template>

<style scoped>
.shell {
  height: 100%;
  max-width: 860px;
  margin: 0 auto;
  padding: 72px 40px 40px;
  display: flex;
  flex-direction: column;
  gap: 36px;
  overflow: auto;
}

.head {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.stage {
  align-self: flex-start;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--accent);
  border: 1px solid rgba(216, 166, 87, 0.35);
  border-radius: 3px;
  padding: 3px 8px;
}

h1 {
  font-size: 34px;
  line-height: 1.2;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.tagline {
  color: var(--muted);
  font-size: 14px;
}

.grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
}

@media (max-width: 760px) {
  .grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.card {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 18px 20px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

h2 {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.via {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.06em;
  color: var(--accent);
  text-transform: none;
}

.meta {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.meta-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  border-bottom: 1px dashed var(--line);
  padding-bottom: 6px;
}

.meta-row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

dt {
  color: var(--dim);
  font-size: 12px;
}

dd {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
}

.card-foot {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 2px;
}

.btn {
  font: inherit;
  font-size: 12px;
  color: var(--text);
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: 5px;
  padding: 5px 12px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.btn:active {
  transform: translateY(1px);
}

.stamp {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--dim);
}

.checks {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.checks li {
  display: flex;
  gap: 9px;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.5;
}

.tick {
  color: var(--ok);
  font-family: var(--font-mono);
  font-size: 12px;
  flex: none;
  padding-top: 1px;
}

.error {
  font-family: var(--font-mono);
  font-size: 12px;
  color: #e06c75;
  border: 1px solid rgba(224, 108, 117, 0.35);
  border-radius: 6px;
  padding: 10px 14px;
  background: rgba(224, 108, 117, 0.06);
}

.foot {
  margin-top: auto;
  border-top: 1px solid var(--line);
  padding-top: 16px;
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: var(--dim);
  line-height: 1.6;
}

.next {
  flex: none;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--accent);
  padding-top: 3px;
}
</style>
