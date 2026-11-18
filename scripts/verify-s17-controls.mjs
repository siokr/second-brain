import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withElectronFixture } from './electron-ui-fixture.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const { openAppDatabase } = require('../out/verify/main/db/index.js')
const q = JSON.stringify
let passed = 0
let failed = 0

function check(label, ok, details = '') {
  if (ok) passed += 1
  else failed += 1
  console.log(`${ok ? '✓' : '✗'} ${label}${details ? ` — ${details}` : ''}`)
}

function seed(file) {
  const app = openAppDatabase(file)
  try {
    const role = app.repos.roles.create({ name: '学习者' })
    const branch = app.repos.branches.create({ roleId: role.id, name: '待整理' })
    app.repos.templates.create({ name: '读书记录', fields: [{ key: 'author', label: '作者', type: 'text' }] })
    app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '测试条目', bodyMd: '' })
  } finally {
    app.close()
  }
}

async function click(cdp, selector) {
  await cdp.evaluate(`document.querySelector(${q(selector)})?.click()`)
}

async function verifyTemplateIcons() {
  await withElectronFixture({
    root: ROOT,
    label: 's17-template-icons',
    seed: ({ userData }) => seed(join(userData, 'second-brain.db'))
  }, async (cdp) => {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false
    })
    if (!await cdp.waitFor(`Boolean([...document.querySelectorAll('.cards .card')].find(el => el.textContent.includes('测试条目')))`, 1500)) {
      throw new Error('演示条目没有载入')
    }
    await cdp.evaluate(`[...document.querySelectorAll('.cards .card')].find(el => el.textContent.includes('测试条目'))?.click()`)
    if (!await cdp.waitFor(`Boolean(document.querySelector('[data-test="editor-menu"]'))`, 1000)) {
      throw new Error('编辑器没有打开')
    }
    await click(cdp, '[data-test="editor-menu"]')
    await cdp.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim() === '模板管理')?.click()`)
    if (!await cdp.waitFor(`Boolean(document.querySelector('.modal'))`, 1000)) {
      throw new Error('模板弹窗没有打开')
    }

    const result = await cdp.evaluate(`(() => {
      const close = document.querySelector('[data-test="template-close"]')
      const remove = document.querySelector('[data-test="template-field-remove"]')
      return {
        ok: Boolean(close?.querySelector('svg') && remove?.querySelector('svg') &&
          close.getAttribute('aria-label') === '关闭模板' &&
          remove.getAttribute('aria-label') === '删除字段' &&
          close.getAttribute('title') === '关闭模板' &&
          remove.getAttribute('title') === '删除字段' &&
          close.querySelector('path')?.getAttribute('d') === 'M4 4l8 8M12 4l-8 8' &&
          remove.querySelector('path')?.getAttribute('d')?.startsWith('M2.8 4.5h10.4')),
        closeLabel: close?.getAttribute('aria-label') ?? null,
        removeLabel: remove?.getAttribute('aria-label') ?? null,
        closeTitle: close?.getAttribute('title') ?? null,
        removeTitle: remove?.getAttribute('title') ?? null,
        closeSvg: Boolean(close?.querySelector('svg')),
        removeSvg: Boolean(remove?.querySelector('svg')),
        closeGlyph: close?.querySelector('path')?.getAttribute('d') ?? null,
        removeGlyph: remove?.querySelector('path')?.getAttribute('d') ?? null
      }
    })()`)
    check('模板关闭和字段删除按钮可见且有名称', result.ok, JSON.stringify(result))

    const rowsBeforeRemove = await cdp.evaluate(`document.querySelectorAll('[data-test="template-field-remove"]').length`)
    await click(cdp, '[data-test="template-field-remove"]')
    const rowRemoved = await cdp.waitFor(
      `document.querySelectorAll('[data-test="template-field-remove"]').length === ${rowsBeforeRemove - 1}`,
      500
    )
    check('点击删除字段会移除对应字段行', rowsBeforeRemove === 1 && rowRemoved)

    await click(cdp, '[data-test="template-close"]')
    check('点击关闭模板会关闭弹窗', await cdp.waitFor(`!document.querySelector('.modal')`, 500))
    check('渲染进程无异常或 console.error', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' / '))
  })
}

const selectedCase = process.argv.includes('--case')
  ? process.argv[process.argv.indexOf('--case') + 1]
  : 'template-icons'

if (selectedCase !== 'template-icons') throw new Error(`未知 S17 控件验收用例：${selectedCase}`)
await verifyTemplateIcons()
console.log(`S17 控件验收：${passed}/${passed + failed} 项通过`)
if (failed) process.exitCode = 1
