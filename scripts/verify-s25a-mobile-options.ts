/**
 * S25A 手机只读形态实测（隔离演示库，不联网，不碰真实库）。
 *
 * 这个脚本只做「候选形态的读数」，不是产品代码：
 * 1) 静态只读包（选定方案）：生成耗时、HTML 体积、是否真的没有任何外部请求
 * 2) 局域网只读 HTTP 服务（未选）：起服务的耗时、同网段访问延迟、token 与只读约束的代价
 * 3) 小程序 / 原生 App：按平台规则评估，不实测（见 docs/decisions-m2-mobile.md）
 *
 * 输出一份可复核的数字表；决策文档里的数字就来自这里。
 */
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { openAppDatabase } from '../main/db/index'
import { buildPhoneBundle } from '../main/mobile/phone-bundle'
import { renderPhonePackage } from '../main/mobile/phone-page'
import { createTestEntryCrypto } from './lib/test-entry-crypto'

let checks = 0
function assert(condition: unknown, message: string): asserts condition {
  checks += 1
  if (!condition) throw new Error(`断言失败：${message}`)
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const now = (): number => Number(process.hrtime.bigint()) / 1e6

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'second-brain-s25a-'))
  const app = openAppDatabase(join(dir, 'second-brain.db'), { crypto: createTestEntryCrypto() })
  const repos = app.repos
  try {
    /* ── 演示库：3 个角色 / 8 个分支 / 120 条公开条目 + 5 条敏感条目 ── */
    const t0 = now()
    const roleA = repos.roles.create({ name: '我自己' })
    const roleB = repos.roles.create({ name: '工作' })
    const roleC = repos.roles.create({ name: '学习' })
    const branchesA = ['日常', '心情', '健康'].map((name) => repos.branches.create({ roleId: roleA.id, name }))
    const branchesB = ['项目', '会议', '复盘'].map((name) => repos.branches.create({ roleId: roleB.id, name }))
    const branchesC = ['读书', '课程'].map((name) => repos.branches.create({ roleId: roleC.id, name }))
    const all = [...branchesA, ...branchesB, ...branchesC]
    const enc = repos.branches.create({ roleId: roleA.id, name: '体检', securityOverride: 'encrypted' })
    const body = '这是一段演示正文。'.repeat(16) + '用来量一下手机只读包在中等正文量下的体积。'
    for (let i = 0; i < 120; i += 1) {
      const branch = all[i % all.length]
      repos.entries.create({
        primaryBranchId: branch.id,
        title: `演示条目 ${i + 1}：${branch.name} 的第 ${i + 1} 条记录`,
        bodyMd: `${body}\n\n第 ${i + 1} 条。`,
        roleIds: [branch.roleId],
        fields: { 序号: i + 1, 标签: i % 2 === 0 ? '示例' : '演示' }
      })
    }
    const encEntry = repos.entries.create({
      primaryBranchId: enc.id, title: '体检报告（敏感）', bodyMd: 'S25A-ENC-MARKER 不该进手机只读包', roleIds: [roleA.id], security: 'encrypted', fields: {}
    })
    assert(Date.now() > 0 && encEntry.id.length > 0, '演示库建好')
    const builtMs = now() - t0

    /* ── 1. 静态只读包：生成耗时 / 体积 / 离线 ── */
    const g0 = now()
    const bundle = buildPhoneBundle({ repos, appVersion: '0.1.0' })
    const bundleMs = now() - g0
    const p0 = now()
    const html = renderPhonePackage(bundle)
    const pageMs = now() - p0
    const htmlBytes = Buffer.byteLength(html, 'utf8')
    assert(bundle.entries.length === 120, '静态包包含 120 条公开条目')
    assert(!html.includes('S25A-ENC-MARKER'), '静态包不含敏感标记')
    assert(!html.includes('http://') && !html.includes('https://'), '静态包没有任何外部 URL（可离线）')
    assert(htmlBytes < 2 * 1024 * 1024, `静态包体积 < 2MB（实际 ${htmlBytes}）`)

    /* ── 2. 局域网只读 HTTP 服务（候选，未选）：延迟 + token + 只读 ── */
    const token = randomBytes(12).toString('hex')
    const s0 = now()
    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.searchParams.get('k') !== token) {
        res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }).end('需要访问口令')
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' }).end('只读')
        return
      }
      if (url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html)
        return
      }
      if (url.pathname === '/api/bundle') {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(bundle))
        return
      }
      res.writeHead(404).end('not found')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert(address && typeof address === 'object', '服务已监听')
    const port = (address as { port: number }).port
    const serverMs = now() - s0
    const base = `http://127.0.0.1:${port}`

    const unauth = await fetch(`${base}/`)
    assert(unauth.status === 401, '没有口令的请求被拒（401）')
    const unauthBody = await unauth.text()
    assert(!unauthBody.includes('手机只读'), '未授权的响应不含页面内容')

    const latencies: number[] = []
    for (let i = 0; i < 20; i += 1) {
      const r0 = now()
      const response = await fetch(`${base}/?k=${token}`)
      assert(response.status === 200, '带口令能取到手机只读页')
      await response.text()
      latencies.push(now() - r0)
    }
    const bundleLatencies: number[] = []
    for (let i = 0; i < 20; i += 1) {
      const r0 = now()
      const response = await fetch(`${base}/api/bundle?k=${token}`)
      await response.text()
      bundleLatencies.push(now() - r0)
    }
    const post = await fetch(`${base}/api/bundle?k=${token}`, { method: 'POST', body: 'x' })
    assert(post.status === 405, '只读服务拒绝 POST（405）')
    const unknown = await fetch(`${base}/api/write?k=${token}`, { method: 'POST', body: 'x' })
    assert(unknown.status === 405 || unknown.status === 404, '没有写入口（未知路径也 405/404）')

    await new Promise<void>((resolve) => server.close(() => resolve()))

    /* ── 3. 数字表 ── */
    const summary = {
      demo: { entries: 120, branches: 11, builtMs: Math.round(builtMs) },
      staticPackage: {
        bundleMs: Math.round(bundleMs),
        pageMs: Math.round(pageMs),
        totalMs: Math.round(bundleMs + pageMs),
        htmlBytes,
        entries: bundle.entries.length
      },
      lanServer: {
        startMs: Math.round(serverMs),
        pageMedianMs: Number(median(latencies).toFixed(1)),
        bundleMedianMs: Number(median(bundleLatencies).toFixed(1)),
        unauthStatus: unauth.status,
        postStatus: post.status
      }
    }
    console.log(JSON.stringify(summary, null, 2))
    console.log(`\n✅ S25A 手机只读形态实测通过：${checks} 项断言`)
  } finally {
    app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error('\n❌ S25A 手机只读形态实测失败：')
  console.error(error instanceof Error ? error.stack : error)
  process.exitCode = 1
})
