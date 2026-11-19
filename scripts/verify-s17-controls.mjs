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
    app.repos.roles.create({ name: '写作者' })
    app.repos.branches.create({ roleId: role.id, name: '已归档' })
    const template = app.repos.templates.create({ name: '读书记录', fields: [{ key: 'author', label: '作者', type: 'text' }] })
    app.repos.templates.create({ name: '研究笔记', fields: [{ key: 'topic', label: '主题', type: 'text' }] })
    const entry = app.repos.entries.create({
      primaryBranchId: branch.id,
      roleIds: [role.id],
      templateId: template.id,
      fields: { author: '旧作者' },
      title: '测试条目',
      bodyMd: ''
    })
    const sibling = app.repos.entries.create({ primaryBranchId: branch.id, roleIds: [role.id], title: '参照条目', bodyMd: '' })
    return { entryId: entry.id, siblingId: sibling.id }
  } finally {
    app.close()
  }
}

async function verifyPropertyForm() {
  await withElectronFixture({
    root: ROOT,
    label: 's17-property-form',
    seed: ({ userData }) => seed(join(userData, 'second-brain.db'))
  }, async (cdp, { seeded }) => {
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
    await requireClick(cdp, `[...document.querySelectorAll('.cards .card')].find(el => el.textContent.includes('参照条目'))`, '参照条目')
    await requireClick(cdp, `[...document.querySelectorAll('.cards .card')].find(el => el.textContent.includes('测试条目'))`, '测试条目')
    if (!await cdp.waitFor(`Boolean(document.querySelector('[data-test="editor-properties-toggle"]'))`, 1000)) {
      throw new Error('编辑器没有打开')
    }
    await requireClick(cdp, `document.querySelector('[data-test="editor-properties-toggle"]')`, '属性展开按钮')
    const formExists = await cdp.waitFor(`Boolean(document.querySelector('[data-test="entry-properties-form"]'))`, 500)
    check('属性控件由 EntryProperties 表单承载', formExists)
    if (!formExists) return

    await requireClick(cdp,
      `[...document.querySelectorAll('[data-test="entry-properties-form"] .role-pill')].find(el => el.textContent.includes('写作者'))`,
      '写作者角色')
    await requireClick(cdp, `document.querySelector('[role="combobox"][aria-label="密级"]')`, '密级下拉')
    await requireClick(cdp,
      `[...document.querySelectorAll('[role="listbox"] [role="option"]')].find(el => el.textContent.includes('加密'))`,
      '加密选项')
    await requireClick(cdp, `document.querySelector('[data-test="branch-picker"]')`, '分支选择器')
    await requireClick(cdp,
      `[...document.querySelectorAll('.float-tree .row')].find(el => el.querySelector('.name')?.textContent.trim() === '已归档')`,
      '已归档分支')
    await requireClick(cdp, `document.querySelector('[role="combobox"][aria-label="模板"]')`, '模板下拉')
    await requireClick(cdp,
      `[...document.querySelectorAll('[role="listbox"] [role="option"]')].find(el => el.textContent.includes('研究笔记'))`,
      '研究笔记模板')
    await requireInput(cdp, `document.querySelector('#f-topic')`, '模板抽取', '主题字段')

    const beforeSwitch = await cdp.evaluate(`(() => {
      const active = document.querySelector('[data-test="tab-${seeded.entryId}"]')
      return {
        dirty: Boolean(active?.querySelector('.dot')),
        roleOn: [...document.querySelectorAll('[data-test="entry-properties-form"] .role-pill')].some(el => el.textContent.includes('写作者') && el.classList.contains('on')),
        branch: document.querySelector('[data-test="branch-picker"]')?.textContent.trim(),
        security: document.querySelector('[role="combobox"][aria-label="密级"]')?.textContent.trim(),
        template: document.querySelector('[role="combobox"][aria-label="模板"]')?.textContent.trim(),
        topic: document.querySelector('#f-topic')?.value,
        oldFieldGone: !document.querySelector('#f-author')
      }
    })()`)
    await requireClick(cdp, `document.querySelector('[data-test="tab-${seeded.siblingId}"]')`, '参照条目标签')
    await requireClick(cdp, `document.querySelector('[data-test="tab-${seeded.entryId}"]')`, '测试条目标签')
    const afterSwitch = await cdp.evaluate(`({
      dirty: Boolean(document.querySelector('[data-test="tab-${seeded.entryId}"] .dot')),
      roleOn: [...document.querySelectorAll('[data-test="entry-properties-form"] .role-pill')].some(el => el.textContent.includes('写作者') && el.classList.contains('on')),
      branch: document.querySelector('[data-test="branch-picker"]')?.textContent.trim(),
      security: document.querySelector('[role="combobox"][aria-label="密级"]')?.textContent.trim(),
      template: document.querySelector('[role="combobox"][aria-label="模板"]')?.textContent.trim(),
      topic: document.querySelector('#f-topic')?.value,
      oldFieldGone: !document.querySelector('#f-author')
    })`)
    const expected = {
      dirty: true,
      roleOn: true,
      branch: '已归档',
      security: '加密',
      template: '研究笔记',
      topic: '模板抽取',
      oldFieldGone: true
    }
    check('属性改动标记当前标签且切换标签后草稿保持',
      JSON.stringify(beforeSwitch) === JSON.stringify(expected) && JSON.stringify(afterSwitch) === JSON.stringify(expected),
      JSON.stringify({ beforeSwitch, afterSwitch }))
    check('渲染进程无异常或 console.error', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' / '))
  })
}

async function verifyPropertySurfaces() {
  await withElectronFixture({
    root: ROOT,
    label: 's17-property-surfaces',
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
    await requireClick(cdp, `[...document.querySelectorAll('.cards .card')].find(el => el.textContent.includes('测试条目'))`, '测试条目')
    await requireClick(cdp, `document.querySelector('[data-test="editor-properties-toggle"]')`, '属性入口')
    const popoverOpened = await cdp.waitFor(`Boolean(document.querySelector('[data-test="editor-properties-popover"]'))`, 500)
    const popoverFocused = await cdp.waitFor(`document.activeElement?.getAttribute('data-test') === 'properties-popover-close'`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="properties-popover-close"]')`, '属性关闭按钮')
    const closeFocus = await cdp.waitFor(`!document.querySelector('[data-test="editor-properties-popover"]') && document.activeElement?.getAttribute('data-test') === 'editor-properties-toggle'`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="editor-properties-toggle"]')`, '再次打开属性入口')
    const reopenFocus = await cdp.waitFor(`document.activeElement?.getAttribute('data-test') === 'properties-popover-close'`, 500)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    const escapeFocus = await cdp.waitFor(`!document.querySelector('[data-test="editor-properties-popover"]') && document.activeElement?.getAttribute('data-test') === 'editor-properties-toggle'`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="editor-properties-toggle"]')`, '固定前打开属性入口')

    await requireClick(cdp, `document.querySelector('[data-test="properties-pin"]')`, '固定到侧栏')
    const pinned = await cdp.waitFor(`Boolean(document.querySelector('[data-test="editor-inspector"]')) && !document.querySelector('[data-test="editor-properties-popover"]')`, 500)
    const inspectorState = await cdp.evaluate(`(() => ({
      inspectorCount: document.querySelectorAll('[data-test="editor-inspector"]').length,
      tabs: [...document.querySelectorAll('[data-test^="inspector-tab-"]')].map(el => el.textContent.trim()),
      properties: Boolean(document.querySelector('[data-test="inspector-properties"]'))
    }))()`)

    const tabFocused = await cdp.evaluate(`(() => {
      const tab = document.querySelector('[data-test="inspector-tab-properties"]')
      if (!(tab instanceof HTMLElement)) return false
      tab.focus()
      return document.activeElement === tab && tab.getAttribute('tabindex') === '0'
    })()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    const endSelectsReferences = await cdp.waitFor(`document.activeElement?.getAttribute('data-test') === 'inspector-tab-references' &&
      document.querySelector('[data-test="inspector-tab-references"]')?.getAttribute('aria-selected') === 'true'`, 500)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
    const arrowSelectsAttachments = await cdp.waitFor(`document.activeElement?.getAttribute('data-test') === 'inspector-tab-attachments' &&
      document.querySelector('[data-test="inspector-tab-attachments"]')?.getAttribute('tabindex') === '0'`, 500)
    const tabAriaLinked = await cdp.evaluate(`['properties','attachments','references'].every(id => {
      const tab = document.querySelector('[data-test="inspector-tab-' + id + '"]')
      return tab?.getAttribute('aria-controls') === 'inspector-panel-' + id
    }) && (() => {
      const panel = document.querySelector('#inspector-panel-attachments')
      return panel?.getAttribute('role') === 'tabpanel' && panel?.getAttribute('aria-labelledby') === 'inspector-tab-attachments'
    })()`)

    await requireClick(cdp, `document.querySelector('[data-test="inspector-tab-attachments"]')`, '附件页签')
    const attachmentBody = await cdp.waitFor(`Boolean(document.querySelector('[data-test="inspector-attachments"]')?.offsetParent &&
      [...document.querySelectorAll('[data-test="inspector-attachments"] .drop span')].some(el => el.textContent.includes('把文件拖进来')))`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="inspector-tab-references"]')`, '引用页签')
    const referenceBody = await cdp.waitFor(`Boolean(document.querySelector('[data-test="inspector-references"]')?.offsetParent &&
      document.querySelector('[data-test="inspector-references"] [role="combobox"][aria-label="挂到哪个分支"]'))`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="inspector-tab-properties"]')`, '属性页签')
    await requireClick(cdp, `document.querySelector('[data-test="properties-unpin"]')`, '取消固定')
    const unpinned = await cdp.waitFor(`!document.querySelector('[data-test="editor-inspector"]') && Boolean(document.querySelector('[data-test="editor-properties-popover"]'))`, 500)

    await requireClick(cdp, `document.querySelector('[data-test="properties-pin"]')`, '再次固定')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 880,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false
    })
    const narrowClosedInspector = await cdp.waitFor(`!document.querySelector('[data-test="editor-inspector"]')`, 500)
    const narrowUsesPopover = await cdp.waitFor(`Boolean(document.querySelector('[data-test="editor-properties-popover"]'))`, 500)
    const storedPinned = await cdp.evaluate(`localStorage.getItem('second-brain:properties-pinned')`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    const narrowEscapeClosedPopover = await cdp.waitFor(`!document.querySelector('[data-test="editor-properties-popover"]') && !document.querySelector('[data-test="editor-inspector"]')`, 500)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false
    })
    const wideRestoresInspector = await cdp.waitFor(`document.querySelectorAll('[data-test="editor-inspector"]').length === 1 && !document.querySelector('[data-test="editor-properties-popover"]')`, 500)
    await cdp.send('Page.reload', { ignoreCache: true })
    const reloadInspector = await cdp.waitFor(`document.querySelectorAll('[data-test="editor-inspector"]').length === 1 &&
      !document.querySelector('[data-test="editor-properties-popover"]') && localStorage.getItem('second-brain:properties-pinned') === 'true'`, 1500)

    check('属性浮层可固定为单列检查器', popoverOpened && popoverFocused && closeFocus &&
      reopenFocus && escapeFocus && pinned &&
      inspectorState.inspectorCount === 1 && inspectorState.tabs.join(',') === '属性,附件,引用' && inspectorState.properties)
    check('检查器页签支持键盘与 ARIA 关联', tabFocused && endSelectsReferences && arrowSelectsAttachments && tabAriaLinked)
    check('检查器页签切换对应内容', attachmentBody && referenceBody)
    check('取消固定恢复浮层偏好', unpinned)
    check('窄窗口临时使用浮层且保留固定偏好', narrowClosedInspector && narrowUsesPopover &&
      narrowEscapeClosedPopover && storedPinned === 'true' && wideRestoresInspector && reloadInspector,
      JSON.stringify({ narrowClosedInspector, narrowUsesPopover, narrowEscapeClosedPopover, storedPinned, wideRestoresInspector, reloadInspector }))
    check('渲染进程无异常或 console.error', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' / '))
  })
}

async function click(cdp, selector) {
  await cdp.evaluate(`document.querySelector(${q(selector)})?.click()`)
}

async function requireClick(cdp, expression, label) {
  if (!await cdp.waitFor(`Boolean(${expression})`, 1000)) throw new Error(`找不到${label}`)
  const clicked = await cdp.evaluate(`(() => {
    const element = ${expression}
    if (!(element instanceof HTMLElement) || element.disabled) return false
    element.click()
    return true
  })()`)
  if (!clicked) throw new Error(`${label}不可点击`)
}

async function requireInput(cdp, expression, value, label) {
  if (!await cdp.waitFor(`Boolean(${expression})`, 1000)) throw new Error(`找不到${label}`)
  const filled = await cdp.evaluate(`(() => {
    const input = ${expression}
    if (!(input instanceof HTMLInputElement)) return false
    input.value = ${q(value)}
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)
  if (!filled) throw new Error(`${label}不可输入`)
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

if (!['template-icons', 'property-form', 'property-surfaces'].includes(selectedCase)) throw new Error(`未知 S17 控件验收用例：${selectedCase}`)
if (selectedCase === 'template-icons') await verifyTemplateIcons()
else if (selectedCase === 'property-form') await verifyPropertyForm()
else await verifyPropertySurfaces()
console.log(`S17 控件验收：${passed}/${passed + failed} 项通过`)
if (failed) process.exitCode = 1
