<script setup lang="ts">
/**
 * 保险库面板（S8.3）。
 *
 * 三种状态共用一个组件，因为它们之间是同一个流程的不同阶段：
 *   1. 未初始化 → 设置主密码 → **必须抄下恢复码并重新输入一遍**
 *   2. 已初始化但锁定 → 输入主密码，或走恢复码
 *   3. 已解锁 → 显示会话剩余天数、立即锁定、改密码
 *
 * ## 为什么「重新输入恢复码」是强制的，不是可跳过
 *
 * 用户原话：「恢复码一辈子可能只抄一次，抄错一次就永久丢数据」。
 * 如果只是把 12 个词显示出来让用户「记得抄」，绝大多数人会点「我已抄好」
 * 然后直接过——而他们可能抄错了一个词，且永远不会知道。
 * 强制重输一遍是唯一能当场发现抄错的办法（校验位会立刻指出来）。
 *
 * ## 主密钥永不过桥
 *
 * 这个组件从头到尾拿不到任何密钥材料，只有 status / 结果对象。
 */
import { computed, onMounted, ref } from 'vue'
import type { VaultStatus, BackupConfigView, BackupEntryView } from '@shared/ipc'
import NavIcon from './NavIcon.vue'

const emit = defineEmits<{
  (event: 'changed'): void
}>()

const status = ref<VaultStatus | null>(null)
const error = ref<string | null>(null)
const errorHint = ref<string | null>(null)

/** 首次设置流程 */
const setup = ref({ password: '', confirm: '', running: false })
/** 解锁流程 */
const unlock = ref({ password: '', running: false, showRecovery: false, recovery: '' })
/** 恢复码展示与确认 */
const recovery = ref<{ words: string[]; text: string; confirmInput: string; checked: boolean } | null>(null)
/** 改密码 */
const changing = ref({ open: false, oldPassword: '', newPassword: '', confirm: '', running: false })
/** 加密备份（S10） */
const backup = ref({
  config: null as BackupConfigView | null,
  list: [] as BackupEntryView[],
  password: '',
  running: false,
  error: null as string | null,
  result: null as null | { ok: boolean; message: string; verifyOk: boolean }
})

/** 存量迁移（S8.4）：还有多少条明文没加密 + 执行状态 */
const migration = ref({
  pending: 0,
  running: false,
  confirmOpen: false,
  result: null as null | {
    ok: boolean
    migrated: number
    alreadySealed: number
    backupDeleted: boolean
    backupPath: string | null
    message: string
  }
})

const canSetup = computed(
  () => setup.value.password.length >= 8 && setup.value.password === setup.value.confirm
)

const recoveryMatches = computed(() => {
  if (!recovery.value) return false
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .split(/[\s,，、;；]+/)
      .map((t) => t.replace(/^\d+[.)、:：]?/, ''))
      .filter(Boolean)
  const a = normalize(recovery.value.confirmInput)
  const b = recovery.value.words
  return a.length === b.length && a.every((w, i) => w === b[i])
})

function clearError(): void {
  error.value = null
  errorHint.value = null
}

function showFailure(failure: { message: string; hint: string }): void {
  error.value = failure.message
  errorHint.value = failure.hint
}

async function refresh(): Promise<void> {
  status.value = await window.bridge.vaultStatus()
  if (status.value?.unlocked) {
    try {
      const info = await window.bridge.vaultPendingMigration()
      migration.value.pending = info.count
    } catch {
      migration.value.pending = 0
    }
  }
  // 备份状态与保险库锁状态无关：定时备份在后台跑
  try {
    const st = await window.bridge.backupStatus()
    backup.value.config = st.config
    backup.value.list = st.backups
  } catch {
    backup.value.config = null
  }
}

/** 显示到分钟：备份是日常操作，精确到秒没意义还挤 */
function formatWhen(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function doSetBackupPassword(): Promise<void> {
  backup.value.error = null
  try {
    const res = await window.bridge.backupSetPassword(backup.value.password)
    if (!res.ok) {
      backup.value.error = res.message
      return
    }
    backup.value.config = res.config
    backup.value.password = ''
    backup.value.result = { ok: true, message: '备份密码已保存。', verifyOk: true }
  } catch (err) {
    backup.value.error = err instanceof Error ? err.message : '保存备份密码失败。'
  }
}

async function doBackupNow(): Promise<void> {
  backup.value.error = null
  backup.value.running = true
  try {
    const res = await window.bridge.backupRun()
    if (!res.ok) {
      backup.value.error = res.message
      return
    }
    backup.value.result = {
      ok: res.verifyOk,
      message: res.message,
      verifyOk: res.verifyOk
    }
    await refresh()
  } catch (err) {
    backup.value.error = err instanceof Error ? err.message : '备份失败。'
  } finally {
    backup.value.running = false
  }
}

/** 执行存量迁移。这是会批量改真实数据的操作，所以界面要求二次确认。 */
async function doMigrate(): Promise<void> {
  clearError()
  migration.value.running = true
  migration.value.confirmOpen = false
  try {
    const result = await window.bridge.vaultMigrate()
    if (!result.ok && !('migrated' in result)) {
      showFailure(result)
      return
    }
    migration.value.result = result as typeof migration.value.result
    migration.value.pending = result.ok ? 0 : migration.value.pending
    if (!result.ok) {
      error.value = result.message
      errorHint.value = '备份已保留，先别删它。'
    }
    await refresh()
    emit('changed')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '迁移失败。'
    errorHint.value = null
  } finally {
    migration.value.running = false
  }
}

onMounted(refresh)

async function doSetup(): Promise<void> {
  if (!canSetup.value) return
  clearError()
  setup.value.running = true
  try {
    const result = await window.bridge.vaultInitialize(setup.value.password)
    if (!result.ok) {
      showFailure(result)
      return
    }
    status.value = result.status
    recovery.value = {
      words: result.recovery.words,
      text: result.recovery.text,
      confirmInput: '',
      checked: false
    }
    if (result.sessionWarning) {
      error.value = result.sessionWarning
      errorHint.value = '主密码已经设置好了，只是下次打开需要重新输入。'
    }
    setup.value.password = ''
    setup.value.confirm = ''
  } finally {
    setup.value.running = false
  }
}

async function doUnlock(): Promise<void> {
  clearError()
  unlock.value.running = true
  try {
    const result = unlock.value.showRecovery
      ? await window.bridge.vaultUnlockWithRecovery(unlock.value.recovery)
      : await window.bridge.vaultUnlock(unlock.value.password)
    if (!result.ok) {
      showFailure(result)
      return
    }
    status.value = result.status
    unlock.value.password = ''
    unlock.value.recovery = ''
    emit('changed')
  } finally {
    unlock.value.running = false
  }
}

async function doLock(): Promise<void> {
  const result = await window.bridge.vaultLock()
  if (result.ok) {
    status.value = result.status
    emit('changed')
  }
}

async function doChangePassword(): Promise<void> {
  if (changing.value.newPassword !== changing.value.confirm) {
    error.value = '两次输入的新密码不一致。'
    errorHint.value = null
    return
  }
  clearError()
  changing.value.running = true
  try {
    /* 改密码失败（旧密码错）时主进程直接抛异常，
     * 因为 VaultSimpleOk 的语义是「这个操作不会失败」。
     * 这里接住它并显示成一句话，而不是让未捕获的 rejection 冒到控制台。 */
    const result = await window.bridge.vaultChangePassword({
      oldPassword: changing.value.oldPassword,
      newPassword: changing.value.newPassword
    })
    status.value = result.status
    changing.value = { open: false, oldPassword: '', newPassword: '', confirm: '', running: false }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '修改主密码失败。'
    errorHint.value = null
  } finally {
    changing.value.running = false
  }
}

/** 恢复码确认通过后，界面回到正常状态 */
async function finishRecovery(): Promise<void> {
  if (!recoveryMatches.value) return
  recovery.value = null
  // 必须在本地刷新：migration.pending 只在这里更新，
  // 只 emit('changed') 的话父组件刷新了、本面板的「还有 N 条明文」仍是 0，
  // 迁移入口就不会出现（真实踩到的坑）。
  await refresh()
  emit('changed')
}

async function copyRecovery(): Promise<void> {
  if (!recovery.value) return
  await navigator.clipboard.writeText(recovery.value.words.join(' '))
  recovery.value.checked = true
}
</script>

<template>
  <div class="vault">
    <!-- ① 首次设置：还没设置过主密码 -->
    <template v-if="status && !status.initialized">
      <div class="head">
        <NavIcon name="lock" :size="20" class="glyph" />
        <h3>设置主密码</h3>
      </div>
      <p class="lede">
        设置之后，加密分支里的标题、正文、字段都会以密文存进数据库。
        忘记主密码可以用恢复码找回——但<strong>恢复码丢了就真的找不回来了</strong>。
      </p>

      <label class="field">
        <span>主密码</span>
        <input v-model="setup.password" type="password" placeholder="至少 8 位" autocomplete="new-password" />
      </label>
      <label class="field">
        <span>再输一次</span>
        <input v-model="setup.confirm" type="password" autocomplete="new-password" />
      </label>
      <p v-if="setup.password && setup.confirm && !canSetup" class="warn">
        两次输入不一致，或密码短于 8 位。
      </p>

      <button class="btn-primary" :disabled="!canSetup || setup.running" @click="doSetup">
        {{ setup.running ? '正在设置…' : '设置主密码' }}
      </button>
    </template>

    <!-- ② 恢复码展示：设置成功后唯一一次出现 -->
    <template v-else-if="recovery">
      <div class="head">
        <NavIcon name="lock" :size="20" class="glyph" />
        <h3>抄下你的恢复码</h3>
      </div>
      <p class="lede danger-lede">
        这是它<strong>唯一一次</strong>出现。请抄在纸上，不要只存电脑里——
        电脑坏了就一起没了。忘记主密码时，只有它能救回数据。
      </p>

      <pre class="code">{{ recovery.text }}</pre>

      <button class="btn-secondary" @click="copyRecovery">
        {{ recovery.checked ? '已复制到剪贴板' : '复制（只是方便，仍建议抄纸）' }}
      </button>

      <label class="field">
        <span>请把这 12 个词重新输入一遍，确认没有抄错</span>
        <textarea v-model="recovery.confirmInput" rows="3" placeholder="按顺序输入，空格分隔" />
      </label>
      <p v-if="recovery.confirmInput && !recoveryMatches" class="warn">
        和上面的恢复码不一致，请逐词核对（顺序也要对）。
      </p>

      <button class="btn-primary" :disabled="!recoveryMatches" @click="finishRecovery">
        抄好了，完成设置
      </button>
    </template>

    <!-- ③ 已初始化但锁定 -->
    <template v-else-if="status && !status.unlocked">
      <div class="head">
        <NavIcon name="lock" :size="20" class="glyph" />
        <h3>保险库已锁定</h3>
      </div>
      <p class="lede">
        输入主密码解锁。<template v-if="status.encryptedBranchCount > 0">
          当前有 <strong>{{ status.encryptedBranchCount }}</strong> 个分支的内容是加密的。
        </template>
      </p>

      <label v-if="!unlock.showRecovery" class="field">
        <span>主密码</span>
        <input
          v-model="unlock.password"
          type="password"
          autocomplete="current-password"
          @keyup.enter="doUnlock"
        />
      </label>

      <label v-else class="field">
        <span>恢复码（12 个词）</span>
        <textarea v-model="unlock.recovery" rows="3" placeholder="空格分隔，序号和大小写无所谓" />
      </label>

      <button class="btn-primary" :disabled="unlock.running" @click="doUnlock">
        {{ unlock.running ? '正在解锁…' : unlock.showRecovery ? '用恢复码解锁' : '解锁' }}
      </button>

      <button class="btn-ghost" @click="unlock.showRecovery = !unlock.showRecovery; clearError()">
        {{ unlock.showRecovery ? '改用主密码' : '忘记密码了？用恢复码' }}
      </button>
    </template>

    <!-- ④ 已解锁 -->
    <template v-else-if="status">
      <div class="head">
        <NavIcon name="unlocked" :size="20" class="glyph ok" />
        <h3>保险库已解锁</h3>
      </div>

      <dl class="facts">
        <div>
          <dt>已加密分支</dt>
          <dd>{{ status.encryptedBranchCount }}</dd>
        </div>
        <div>
          <dt>免密登录</dt>
          <dd v-if="status.session">
            还剩 {{ status.session.daysLeft }} 天
          </dd>
          <dd v-else class="dim">未启用</dd>
        </div>
      </dl>

      <p class="lede">
        解锁状态只在这台机器、这个 Windows 账号下有效。
        换机器需要重新输入主密码。
      </p>

      <!-- 存量迁移（S8.4）-->
      <section v-if="migration.pending > 0 || migration.result" class="migrate">
        <h4>存量内容迁移</h4>
        <p v-if="migration.pending > 0" class="lede">
          还有 <strong>{{ migration.pending }}</strong> 条在加密分支里的内容是<strong>明文</strong>。
          迁移会把它们逐条加密，并校验每一条都能原样读回。
        </p>

        <div v-if="migration.confirmOpen" class="confirm-box">
          <p class="danger-lede">
            迁移前会自动备份整个数据库。<strong>迁移成功后那份备份会被删除</strong>——
            因为里面是加密前的明文，留着就等于没加密。
            校验只要有一条不通过，备份会保留，数据也不会被改坏。
          </p>
          <div class="row">
            <button class="btn-danger" :disabled="migration.running" @click="doMigrate">
              {{ migration.running ? '正在迁移…' : '确认迁移' }}
            </button>
            <button class="btn-ghost" :disabled="migration.running" @click="migration.confirmOpen = false">
              取消
            </button>
          </div>
        </div>

        <button
          v-else-if="migration.pending > 0"
          class="btn-secondary"
          :disabled="migration.running"
          @click="migration.confirmOpen = true"
        >
          开始迁移
        </button>

        <p v-if="migration.result" :class="migration.result.ok ? 'ok-text' : 'error'">
          {{ migration.result.message }}
        </p>
        <p v-if="migration.result && !migration.result.backupDeleted && migration.result.backupPath" class="hint">
          备份仍在：{{ migration.result.backupPath }}
        </p>
        <p v-else-if="migration.result && migration.result.backupDeleted" class="hint">
          明文备份已清理，新内容全部以密文存储。
        </p>
      </section>

      <!-- 加密备份（S10）-->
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
          <input v-model="backup.password" type="password" autocomplete="new-password" />
        </label>
        <div class="row">
          <button
            class="btn-secondary"
            :disabled="backup.password.length < 8 || backup.running"
            @click="doSetBackupPassword"
          >
            保存密码
          </button>
          <button class="btn-primary" :disabled="backup.running" @click="doBackupNow">
            {{ backup.running ? '正在备份…' : '立即备份' }}
          </button>
        </div>

        <p v-if="backup.error" class="error">{{ backup.error }}</p>
        <p v-if="backup.result" :class="backup.result.ok ? 'ok-text' : 'error'">
          {{ backup.result.message }}
        </p>
        <p v-if="backup.result && !backup.result.verifyOk" class="error">
          <strong>这份备份没有通过验证</strong>，不要依赖它。
        </p>

        <p v-if="backup.config?.lastError" class="error">
          上次备份失败：{{ backup.config.lastError }}
        </p>
        <p v-if="backup.list.length > 0" class="hint">
          已有 {{ backup.list.length }} 份备份，最新一份
          {{ formatWhen(backup.list[0]?.at ?? 0) }}。
        </p>
      </section>

      <div class="row">
        <button class="btn-secondary" @click="changing.open = !changing.open">
          {{ changing.open ? '取消' : '改主密码' }}
        </button>
        <button class="btn-danger" @click="doLock">立即锁定</button>
      </div>

      <div v-if="changing.open" class="change">
        <label class="field">
          <span>当前主密码</span>
          <input v-model="changing.oldPassword" type="password" autocomplete="current-password" />
        </label>
        <label class="field">
          <span>新主密码</span>
          <input v-model="changing.newPassword" type="password" autocomplete="new-password" />
        </label>
        <label class="field">
          <span>再输一次新密码</span>
          <input v-model="changing.confirm" type="password" autocomplete="new-password" />
        </label>
        <p class="hint">改密码不会重新加密数据，几毫秒就完成。恢复码保持不变。</p>
        <button class="btn-primary" :disabled="changing.running" @click="doChangePassword">
          {{ changing.running ? '正在修改…' : '确认修改' }}
        </button>
      </div>
    </template>

    <p v-if="error" class="error">{{ error }}</p>
    <p v-if="errorHint" class="hint">{{ errorHint }}</p>
  </div>
</template>

<style scoped>
.vault {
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
  font-size: 13px;
  font-weight: 600;
}

.glyph {
  color: var(--muted);
}

.glyph.ok {
  color: var(--ok);
}

.lede {
  margin: 0;
  font-size: 11px;
  line-height: 1.7;
  color: var(--muted);
}

.danger-lede {
  color: var(--warn);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field > span {
  font-size: 10px;
  letter-spacing: 0.06em;
  color: var(--dim);
}

.field input,
.field textarea {
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 4px;
  color: var(--text);
  font: inherit;
  font-size: 12px;
  padding: 6px 8px;
  resize: vertical;
}

.field input:focus,
.field textarea:focus {
  outline: none;
  border-color: var(--accent);
}

.code {
  margin: 0;
  padding: 10px;
  background: var(--panel-2);
  border: 1px solid var(--line-strong);
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.9;
  color: var(--text);
  user-select: text;
  white-space: pre;
  overflow-x: auto;
}

.facts {
  display: flex;
  gap: 22px;
  margin: 0;
}

.facts dt {
  font-size: 10px;
  color: var(--dim);
  margin-bottom: 2px;
}

.facts dd {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--text);
}

.facts dd.dim {
  color: var(--dim);
}

.row {
  display: flex;
  gap: 8px;
}

.change {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.warn {
  margin: 0;
  font-size: 10px;
  color: var(--warn);
}

.error {
  margin: 0;
  font-size: 11px;
  color: var(--danger);
}

.hint {
  margin: 0;
  font-size: 10px;
  line-height: 1.6;
  color: var(--muted);
}

.migrate {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.migrate h4 {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--text);
}

.confirm-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid rgba(217, 140, 95, 0.45);
  border-radius: 4px;
  background: rgba(217, 140, 95, 0.06);
}

.ok-text {
  margin: 0;
  font-size: 11px;
  line-height: 1.7;
  color: var(--ok);
}
</style>
