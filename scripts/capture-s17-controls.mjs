import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')

function seed(file) {
  const app = openAppDatabase(file)
  try {
    const role = app.repos.roles.create({ name: '学习者' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '待整理' })
    const template = app.repos.templates.create({ name: '读书记录', fields: [{ key: 'author', label: '作者', type: 'text' }] })
    app.repos.templates.create({ name: '研究笔记', fields: [{ key: 'topic', label: '主题', type: 'text' }] })
    for (let index = 1; index <= 8; index += 1) {
      app.repos.entries.create({
        primaryBranchId: branch.id,
        roleIds: [role.id],
        templateId: index === 1 ? template.id : null,
        fields: index === 1 ? { author: '勒古恩' } : {},
        title: index === 1 ? '时间之外的阅读札记' : `标签 ${index} · 编辑器控件验收`,
        bodyMd: index === 1 ? '把阅读、引用与属性放在同一个可恢复的工作现场。' : 'S17 fixture 演示内容。'
      })
    }
  } finally {
    app.close()
  }
}

async function requireClick(cdp, expression, label) {
  const clicked = await cdp.evaluate(`(() => { const el = ${expression}; if (!(el instanceof HTMLElement)) return false; el.click(); return true })()`)
  if (!clicked) throw new Error(`无法点击${label}`)
}

async function capture(theme, surface, filename) {
  await withElectronFixture({
    root: ROOT,
    label: `s17-controls-${theme}`,
    seed: ({ userData }) => seed(join(userData, 'second-brain.db'))
  }, async cdp => {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false })
    if (!await cdp.waitFor(`document.querySelectorAll('.cards .card').length === 8`, 1800)) throw new Error('fixture 条目未载入')
    await cdp.evaluate(`localStorage.setItem('second-brain:theme', ${JSON.stringify(theme)})`)
    await cdp.send('Page.reload', { ignoreCache: true })
    if (!await cdp.waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(theme)} && document.querySelectorAll('.cards .card').length === 8`, 1800)) throw new Error('主题重载失败')
    await cdp.evaluate(`[...document.querySelectorAll('.cards .card')].slice(0, 6).forEach(el => el.click())`)
    if (!await cdp.waitFor(`document.querySelectorAll('.tabs [role="tab"]').length === 6`, 1000)) throw new Error('多标签未打开')
    await requireClick(cdp, `document.querySelector('[data-test="editor-properties-toggle"]')`, '属性入口')
    if (surface === 'inspector') {
      await requireClick(cdp, `document.querySelector('[data-test="properties-pin"]')`, '固定属性')
      if (!await cdp.waitFor(`Boolean(document.querySelector('[data-test="editor-inspector"]'))`, 500)) throw new Error('检查器未固定')
    } else {
      await requireClick(cdp, `document.querySelector('[data-test="properties-popover-close"]')`, '关闭属性浮层')
      await requireClick(cdp, `document.querySelector('[data-test="editor-menu"]')`, '编辑器更多操作')
      await requireClick(cdp, `[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim() === '模板管理')`, '模板管理')
      if (!await cdp.waitFor(`Boolean(document.querySelector('.modal'))`, 500)) throw new Error('模板弹窗未打开')
    }
    const representative = await cdp.evaluate(`({
      tabs: document.querySelectorAll('.tabs [role="tab"]').length,
      listActions: [...document.querySelectorAll('.action-row button')].filter(el => el.offsetParent).map(el => el.textContent.trim()),
      inspector: Boolean(document.querySelector('[data-test="editor-inspector"]')),
      modal: Boolean(document.querySelector('.modal'))
    })`)
    if (representative.tabs < 6 || representative.listActions.length < 3 || !(representative.inspector || representative.modal)) {
      throw new Error(`截图状态不完整：${JSON.stringify(representative)}`)
    }
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: false, captureBeyondViewport: false })
    const png = Buffer.from(shot.result.data, 'base64')
    if (png.length >= 100_000) throw new Error(`${filename} 超过 100KB：${png.length} B`)
    mkdirSync(join(ROOT, 'docs', 'assets'), { recursive: true })
    writeFileSync(join(ROOT, 'docs', 'assets', filename), png)
    if (cdp.consoleErrors.length) throw new Error(cdp.consoleErrors.join(' / '))
    console.log(`✓ ${filename}：${png.length} B，${representative.tabs} tabs，${surface}`)
  })
}

await capture('paper', 'inspector', 's17-controls-paper.png')
await capture('neutral-dark', 'modal', 's17-controls-dark.png')
