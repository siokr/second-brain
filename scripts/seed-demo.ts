/**
 * 生成一份演示数据到指定目录（只在显式给出目录时工作）。
 *
 * 用法：
 *   node out/verify/scripts/seed-demo.js "C:\temp\second-brain-demo"
 *
 * 安全约束：
 * - 必须传绝对路径；
 * - 目录里已经有 second-brain.db 就拒绝执行，避免覆盖真实记忆库；
 * - 绝不使用默认的 userData 路径。
 */
import { existsSync, mkdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { openAppDatabase } from '../main/db/index'
import { saveContent } from '../main/storage/content-store'

async function main(): Promise<void> {
  const target = process.argv[2]
  if (!target || !isAbsolute(target)) {
    throw new Error('必须传一个绝对路径作为演示数据目录')
  }
  if (existsSync(join(target, 'second-brain.db'))) {
    throw new Error(`目标目录已有数据库，拒绝覆盖：${join(target, 'second-brain.db')}`)
  }

  mkdirSync(target, { recursive: true })
  const app = openAppDatabase(join(target, 'second-brain.db'))
  const { roles, branches, entries, attachments } = app.repos
  const attachmentsRoot = join(target, 'attachments')

  const gamer = roles.create({ name: 'gamer', icon: '🎮', sort: 1 })
  const work = roles.create({ name: '社畜', icon: '💼', sort: 2 })

  const game = branches.create({ roleId: gamer.id, name: '游戏', sort: 1 })
  const gacha = branches.create({ roleId: gamer.id, parentId: game.id, name: '抽卡', sort: 1 })
  const luck = branches.create({ roleId: gamer.id, parentId: game.id, name: '运气追踪', sort: 2 })
  // 故意撞名：验证"跨角色靠旁支引用"的设计不会让分支互相干扰
  branches.create({ roleId: work.id, name: '项目', sort: 1 })

  const first = entries.create({
    primaryBranchId: gacha.id,
    title: '原神 · 5.2 下半 十连双黄',
    bodyMd: [
      '# 十连双黄',
      '',
      '攒了三周的石头，第 **47 抽** 出了双黄。',
      '',
      '- 限定角色 ×1',
      '- 常驻五星 ×1',
      '',
      '> 那天晚上其实是随手一抽，没抱期望。',
      '',
      '`luck = 2 / 47`'
    ].join('\n'),
    security: 'shared',
    roleIds: [gamer.id]
  })
  entries.create({
    primaryBranchId: gacha.id,
    title: '崩铁 · 保底吃满 90 抽',
    bodyMd: '这次是硬吃保底，歪了个不想要的。记一笔，提醒自己别再半夜抽卡。',
    security: 'public',
    roleIds: [gamer.id]
  })
  entries.create({
    primaryBranchId: luck.id,
    title: '运气自评：最近三期都不太行',
    bodyMd: '近三期平均 78 抽出货，明显高于预期值。可能和心理预期也有关系。',
    security: 'shared',
    roleIds: [gamer.id, work.id]
  })

  const store = await saveContent(attachmentsRoot, new TextEncoder().encode('占位：真实场景是一张抽卡截图'))
  attachments.add({
    entryId: first.id,
    sha256: store.sha256,
    filename: '抽卡结果占位.txt',
    mime: 'text/plain',
    size: store.size
  })

  console.log(`演示数据已写入：${target}`)
  console.log(`条目：${entries.listByBranch(gacha.id).length + entries.listByBranch(luck.id).length} 条；分支：4 个；角色：2 个`)
  app.close()
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
})
