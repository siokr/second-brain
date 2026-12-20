/**
 * S6 验收脚本：AI 提取的解析/对齐、敏感分支拦截、确认入库、key 加密存储。
 *
 * 不联网：ChatClient 用假的，safeStorage 用假的，只验证我们自己的逻辑。
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { AiConfigStore, type SafeStorageLike } from '../main/ai/config'
import { extractProposal, parseJsonObject, type ExtractContext } from '../main/ai/extract'
import { applyDraft, assertAiAllowed, elevateSecurity } from '../main/ai/apply'
import type { ChatClient } from '../main/ai/client'
import type { AiProposalDraft } from '../shared/ai'

let checks = 0

function assert(condition: unknown, message: string): void {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function equal<T>(actual: T, expected: T, message: string): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`
  )
}

function throws(fn: () => unknown, message: string): void {
  let caught: unknown = null
  try {
    fn()
  } catch (err) {
    caught = err
  }
  assert(caught !== null, message)
}

const GOOD = {
  title: '十连双黄',
  summary: '第 47 抽出双黄',
  security: 'shared',
  branch_path: ['游戏', '抽卡'],
  is_new_branch: false,
  /* 与种子里自建的模板同名（「抽卡记录」也是预置模板名，见 main() 里的说明） */
  template_name: '抽卡记录（自建）',
  new_template: null,
  fields: { pulls: '47', got: 'true', mood: '4' },
  role_names: ['gamer']
}

function fakeClient(responses: string[]): ChatClient {
  let index = 0
  return {
    async complete() {
      const response = responses[Math.min(index, responses.length - 1)]
      index += 1
      return response as string
    }
  }
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s6-'))
  const app = openAppDatabase(join(dir, 'verify.db'))
  const { roles, branches, templates } = app.repos

  const gamer = roles.create({ name: 'gamer' })
  const game = branches.create({ roleId: gamer.id, name: '游戏' })
  const gacha = branches.create({ roleId: gamer.id, parentId: game.id, name: '抽卡' })
  branches.create({ roleId: gamer.id, name: '严密', securityOverride: 'encrypted' })

  /*
   * 模板名刻意不叫「抽卡记录」。
   *
   * 迁移 v2 起空库自带 3 个预置模板，其中一个就叫「抽卡记录」。如果这里也建同名的，
   * 「按名字对齐」会命中先插入的那个（预置），断言测的其实是插入顺序，
   * 而不是"能不能按名字找到"——这正是已知缺陷里那条「同名模板让按名字对齐变任意」。
   * 换个不冲突的名字，这条断言才在测它声称要测的东西。
   */
  const template = templates.create({
    name: '抽卡记录（自建）',
    fields: [
      { key: 'pulls', type: 'number' },
      { key: 'got', type: 'boolean' },
      { key: 'mood', type: 'rating', max: 5 }
    ]
  })

  const byId = new Map(branches.listByRole(gamer.id).map((branch) => [branch.id, branch]))
  const context: ExtractContext = {
    branches: branches.listByRole(gamer.id).map((branch) => {
      const path = [branch.name]
      let parent = branch.parentId ? byId.get(branch.parentId) : undefined
      while (parent) {
        path.unshift(parent.name)
        parent = parent.parentId ? byId.get(parent.parentId) : undefined
      }
      return { id: branch.id, path }
    }),
    templates: templates.list(),
    roles: roles.list(),
    currentBranchId: gacha.id
  }

  // ── 解析 + 对齐 ────────────────────────────────────
  const parsed = parseJsonObject(`\`\`\`json\n${JSON.stringify(GOOD)}\n\`\`\``)
  equal(parsed.title, '十连双黄', '能从 ```json 包裹里抠出对象')

  const draft = await extractProposal({ client: fakeClient([JSON.stringify(GOOD)]), context, text: '第47抽双黄了' })
  equal(draft.branchId, gacha.id, '已有分支按路径对齐到 id')
  equal(draft.templateId, template.id, '已有模板按名字对齐到 id')
  equal(draft.fields, { pulls: 47, got: true, mood: 4 }, '字段按模板类型转换（数字/布尔/评分）')
  equal(draft.roleIds, [gamer.id], '角色名对齐到 id')
  equal(draft.security, 'shared', '密级保留')

  // 第一次不是 JSON → 重试一次后成功
  const retried = await extractProposal({
    client: fakeClient(['我觉得这是一条抽卡记录', JSON.stringify(GOOD)]),
    context,
    text: '第47抽双黄了'
  })
  equal(retried.branchId, gacha.id, '解析失败会重试一次')

  // ── 新建分支的对齐 ─────────────────────────────────
  const newBranchDraft = await extractProposal({
    client: fakeClient([
      JSON.stringify({ ...GOOD, branch_path: ['游戏', '新分支X'], is_new_branch: true })
    ]),
    context,
    text: 'x'
  })
  equal(newBranchDraft.branchId, null, '新分支不指向已有 id')
  equal(newBranchDraft.newBranchName, '新分支X', '新分支名取路径末段')
  equal(newBranchDraft.newBranchParentId, game.id, '新分支的父级按前缀对齐')

  const orphan = await extractProposal({
    client: fakeClient([JSON.stringify({ ...GOOD, branch_path: ['没见过的分支'], is_new_branch: true })]),
    context,
    text: 'x'
  })
  equal(orphan.newBranchParentId, gacha.id, '父级对不上时挂到当前分支')

  // ── 敏感分支拦截 ───────────────────────────────────
  throws(() => assertAiAllowed('encrypted', '严密'), '加密分支拒绝 AI')
  throws(() => assertAiAllowed('strict', '更严密'), '严密分支拒绝 AI')
  assertAiAllowed('public', '游戏')
  checks += 1

  equal(elevateSecurity('public', 'shared'), 'shared', '分支更严格时抬高条目密级')
  equal(elevateSecurity('strict', 'public'), 'strict', '已有更高密级不被降低')

  // ── 确认入库 ───────────────────────────────────────
  const toApply: AiProposalDraft = {
    ...draft,
    branchId: null,
    newBranchName: '英语',
    newBranchParentId: game.id,
    templateId: null,
    newTemplate: { name: '学习记录', fields: [{ key: 'score', type: 'number' }] },
    fields: { score: 88 }
  }
  const entry = applyDraft({ repos: app.repos, roleId: gamer.id }, toApply)
  equal(entry.title, '十连双黄', '条目标题来自草稿')
  const createdBranch = branches.get(entry.primaryBranchId)
  equal(createdBranch?.name, '英语', '需要时按草稿新建分支')
  equal(createdBranch?.parentId, game.id, '新分支挂在指定父级下')
  assert(entry.templateId !== null, '需要时按草稿新建模板')
  equal(entry.fields, { score: 88 }, '字段值落库')

  // 目标分支是加密的 → 拒绝入库
  const secret = branches.listByRole(gamer.id).find((branch) => branch.name === '严密')
  throws(
    () =>
      applyDraft(
        { repos: app.repos, roleId: gamer.id },
        { ...draft, branchId: secret?.id ?? null, newBranchName: null, newTemplate: null }
      ),
    '加密分支拒绝 AI 结果入库'
  )

  // ── key 的加密存储 ─────────────────────────────────
  const fakeSafe: SafeStorageLike = {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8').replace(/^enc:/, '')
  }
  const store = new AiConfigStore(dir, fakeSafe)
  const before = await store.status()
  equal(before.keyConfigured, false, '初始没有 key')
  equal(before.provider, 'deepseek', '默认 provider 是 DeepSeek')
  equal(before.model, 'deepseek-flash', '默认模型是 deepseek-flash')

  await store.save({ apiKey: 'sk-test-123456' })
  const after = await store.status()
  equal(after.keyConfigured, true, '保存后 keyConfigured=true')
  equal(await store.readApiKey(), 'sk-test-123456', '能解回原始 key')

  const raw = readFileSync(join(dir, 'ai-config.json'), 'utf8')
  assert(!raw.includes('sk-test-123456'), '配置文件里不能出现明文 key')

  const noEncryption = new AiConfigStore(dir, { ...fakeSafe, isEncryptionAvailable: () => false })
  let rejected = false
  try {
    await noEncryption.save({ apiKey: 'sk-other' })
  } catch {
    rejected = true
  }
  assert(rejected, '安全存储不可用时拒绝保存明文 key')

  /*
   * 密文解不开：换系统账户 / 重装系统 / 把 profile 拷到别处都会这样。
   * 有两点必须守住：
   *   1. 不能把 Chromium 的原文抛给用户（那句话没说下一步做什么）
   *   2. 重填一次 key 必须能修好（不能变成"配了 key 却永远用不了"）
   */
  const brokenSafe: SafeStorageLike = {
    ...fakeSafe,
    decryptString: () => {
      throw new Error(
        'Error while decrypting the ciphertext provided to safeStorage.decryptString.'
      )
    }
  }
  const brokenStore = new AiConfigStore(dir, brokenSafe)
  equal(
    (await brokenStore.status()).keyConfigured,
    true,
    '解不开时 keyConfigured 仍然是 true（文件里确实有密文）——这正是用户困惑的来源'
  )

  let unreadable: unknown = null
  try {
    await brokenStore.readApiKey()
  } catch (err) {
    unreadable = err
  }
  assert(unreadable instanceof Error, '解不开时必须抛错，而不是返回空串去发请求')
  const unreadableMessage = unreadable instanceof Error ? unreadable.message : ''
  assert(
    !unreadableMessage.includes('decryptString'),
    `错误提示里不能出现 Chromium 原文：${unreadableMessage}`
  )
  assert(
    unreadableMessage.includes('解不开'),
    `错误提示要说清是什么问题：${unreadableMessage}`
  )
  assert(
    unreadableMessage.includes('重新填'),
    `错误提示要给出下一步：${unreadableMessage}`
  )
  equal(
    (unreadable as { code?: string }).code,
    'AI_KEY_UNREADABLE',
    '解不开要有独立错误码（和"没配 key"区分开）'
  )

  /* 重填一次就恢复——提示里承诺的事必须真能做到 */
  await brokenStore.save({ apiKey: 'sk-after-reinstall' })
  equal(
    await new AiConfigStore(dir, fakeSafe).readApiKey(),
    'sk-after-reinstall',
    '重填 key 之后（用能解密的 store）必须能读出来'
  )

  app.close()
  rmSync(dir, { recursive: true, force: true })
  console.log(`\n✅ S6 验收通过：${checks} 项断言`)
}

main().catch((err) => {
  console.error('\n❌ S6 验收失败：')
  console.error(err instanceof Error ? err.stack : err)
  process.exitCode = 1
})
