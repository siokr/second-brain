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
import type { VaultStatus } from '@shared/ipc'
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
function finishRecovery(): void {
  if (!recoveryMatches.value) return
  recovery.value = null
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
</style>
