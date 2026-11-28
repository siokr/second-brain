import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withElectronFixture } from './electron-ui-fixture.mjs'

export async function verifyResponsiveActions({ ROOT, seed, check, requireClick }) {
  await withElectronFixture({
    root: ROOT,
    label: 's17-responsive-actions',
    app: join(ROOT, 'scripts/fixtures/s16-editor-main.cjs'),
    env: ({ workspace }) => ({ SECOND_BRAIN_EDITOR_TEST_CONTROLS: workspace }),
    seed: ({ userData }) => seed(join(userData, 'second-brain.db'))
  }, async (cdp, { workspace }) => {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 820, deviceScaleFactor: 1, mobile: false })
    if (!await cdp.waitFor(`Boolean(document.querySelector('[data-test="act-new"]'))`, 1500)) throw new Error('列表操作没有载入')
    const setListWidth = async (width) => {
      await cdp.evaluate(`(() => { const list = document.querySelector('.list-area'); list.style.flex = 'none'; list.style.width = '${width}px' })()`)
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    await setListWidth(320)
    const wide = await cdp.evaluate(`(() => ({
      direct: ['act-import', 'act-ai', 'act-new'].filter(id => document.querySelector('[data-test="' + id + '"]')?.offsetParent).length,
      labels: [...document.querySelectorAll('.action-row > button')].filter(el => el.offsetParent).map(el => el.textContent.trim()),
      primaryCount: document.querySelectorAll('.action-row .btn-primary').length,
      primaryText: document.querySelector('.action-row .btn-primary')?.textContent.trim(),
      overflow: Boolean(document.querySelector('[data-test="list-actions-menu"]')?.offsetParent)
    }))()`)

    await setListWidth(240)
    await cdp.waitFor(`Boolean(document.querySelector('[data-test="list-actions-menu"]')?.offsetParent)`, 500)
    const medium = await cdp.evaluate(`(() => ({
      newText: document.querySelector('[data-test="act-new"]')?.offsetParent ? document.querySelector('[data-test="act-new"]')?.textContent.trim() : '',
      importHidden: !document.querySelector('[data-test="act-import"]')?.offsetParent,
      aiHidden: !document.querySelector('[data-test="act-ai"]')?.offsetParent,
      primaryCount: document.querySelectorAll('.action-row .btn-primary').length,
      primaryText: document.querySelector('.action-row .btn-primary')?.textContent.trim(),
      overflow: Boolean(document.querySelector('[data-test="list-actions-menu"]')?.offsetParent)
    }))()`)
    check('列表宽屏显示三项且新建是唯一主按钮', wide.direct === 3 && wide.labels.join(',') === '导入,AI 提取,新建' && wide.primaryCount === 1 && wide.primaryText === '新建' && !wide.overflow, JSON.stringify(wide))
    check('列表中宽仅保留文字新建且它是唯一主按钮', medium.newText === '新建' && medium.importHidden && medium.aiHidden && medium.primaryCount === 1 && medium.primaryText === '新建' && medium.overflow, JSON.stringify(medium), 'S17-RESPONSIVE-CONTAINER')

    const exclusivity = await cdp.evaluate(`(() => {
      const hidden = [...document.querySelectorAll('[data-test="act-import"], [data-test="act-ai"]')]
      const overflow = document.querySelector('[data-test="list-actions-menu"]')
      return { hidden: hidden.every(el => !el.offsetParent), hiddenAtHitPoint: hidden.every(el => {
        const rect = el.getBoundingClientRect()
        return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) !== el
      }), overflowVisible: Boolean(overflow?.offsetParent) }
    })()`)
    check('容器收窄时 direct 与 overflow 互斥且隐藏项不可命中', exclusivity.hidden && exclusivity.hiddenAtHitPoint && exclusivity.overflowVisible, JSON.stringify(exclusivity))

    const holdUpdate = join(workspace, 'hold-update')
    const updatePending = join(workspace, 'update-pending')
    await requireClick(cdp, `[...document.querySelectorAll('.cards .card')].find(el => el.textContent.includes('测试条目'))`, 'busy 验收测试条目')
    writeFileSync(holdUpdate, '')
    await cdp.evaluate(`(() => {
      const body = document.querySelector('.body-input')
      body.value += '\\n响应式 busy 验收'
      body.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('[data-test="editor-save"]').click()
    })()`)
    for (let attempt = 0; attempt < 80 && !existsSync(updatePending); attempt += 1) await new Promise(resolve => setTimeout(resolve, 25))
    if (!existsSync(updatePending)) throw new Error('等待 busy 保存请求超时')
    await requireClick(cdp, `document.querySelector('[data-test="list-actions-menu"]')`, '禁用态列表更多操作')
    const disabledOverflow = await cdp.evaluate(`(() => {
      const items = [...document.querySelectorAll('[data-test="list-actions-overflow"] [role="menuitem"]')]
      items.forEach(item => item.click())
      return { stayedClosed: items.length === 0, triggerFocused: document.activeElement?.getAttribute('data-test') === 'list-actions-menu', modal: Boolean(document.querySelector('.modal')) }
    })()`)
    check('导入与 AI 全禁时 overflow 保持关闭且不可触发', disabledOverflow.stayedClosed && disabledOverflow.triggerFocused && !disabledOverflow.modal, JSON.stringify(disabledOverflow))
    await cdp.evaluate(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
    rmSync(holdUpdate, { force: true })
    await cdp.waitFor(`!document.querySelector('[data-test="editor-save"]').disabled`, 1500)

    await requireClick(cdp, `document.querySelector('[data-test="role-avatar"]')`, '角色入口')
    await requireClick(cdp, `[...document.querySelectorAll('[role="listbox"][aria-label="角色"] [role="option"]')].find(el => el.textContent.includes('写作者'))`, '无分支角色')
    await cdp.waitFor(`document.querySelector('[data-test="act-import"]')?.disabled && !document.querySelector('[data-test="act-ai"]')?.disabled`, 1000)
    await requireClick(cdp, `document.querySelector('[data-test="list-actions-menu"]')`, '部分禁用列表更多操作')
    const partialInitialFocus = await cdp.evaluate(`(() => {
      const items = [...document.querySelectorAll('[data-test="list-actions-overflow"] [role="menuitem"]')]
      return { disabled: items.map(item => item.disabled), focused: document.activeElement?.textContent.trim() }
    })()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    const partialHomeFocus = await cdp.evaluate(`document.activeElement?.textContent.trim()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 })
    const partialArrowFocus = await cdp.evaluate(`document.activeElement?.textContent.trim()`)
    check('部分禁用时首焦与键盘导航跳过 disabled 项', JSON.stringify(partialInitialFocus.disabled) === '[true,false]' && partialInitialFocus.focused === 'AI 提取' && partialHomeFocus === 'AI 提取' && partialArrowFocus === 'AI 提取', JSON.stringify({ partialInitialFocus, partialHomeFocus, partialArrowFocus }))
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await requireClick(cdp, `document.querySelector('[data-test="role-avatar"]')`, '角色入口')
    await requireClick(cdp, `[...document.querySelectorAll('[role="listbox"][aria-label="角色"] [role="option"]')].find(el => el.textContent.includes('学习者'))`, '恢复有分支角色')
    await cdp.waitFor(`!document.querySelector('[data-test="act-import"]')?.disabled && !document.querySelector('[data-test="act-ai"]')?.disabled`, 1000)
    await new Promise(resolve => setTimeout(resolve, 50))

    await cdp.evaluate(`(() => {
      const originalAdd = document.addEventListener.bind(document)
      const originalRemove = document.removeEventListener.bind(document)
      const active = new Set()
      window.__listListenerAudit = { adds: 0, removes: 0, active, originalAdd, originalRemove }
      document.addEventListener = (type, listener, options) => {
        if (type === 'mousedown') { window.__listListenerAudit.adds += 1; active.add(listener) }
        return originalAdd(type, listener, options)
      }
      document.removeEventListener = (type, listener, options) => {
        if (type === 'mousedown') { window.__listListenerAudit.removes += 1; active.delete(listener) }
        return originalRemove(type, listener, options)
      }
    })()`)
    for (let index = 0; index < 2; index += 1) {
      await requireClick(cdp, `document.querySelector('[data-test="list-actions-menu"]')`, '监听清理列表更多操作')
      await cdp.evaluate(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
      await cdp.waitFor(`!document.querySelector('[data-test="list-actions-overflow"]')`, 500)
    }
    const listenerAudit = await cdp.evaluate(`(() => {
      const audit = window.__listListenerAudit
      document.addEventListener = audit.originalAdd
      document.removeEventListener = audit.originalRemove
      return { adds: audit.adds, removes: audit.removes, active: audit.active.size }
    })()`)
    check('overflow 反复关闭后 document 监听无残留', listenerAudit.adds === listenerAudit.removes && listenerAudit.active === 0, JSON.stringify(listenerAudit))

    await requireClick(cdp, `document.querySelector('[data-test="list-actions-menu"]')`, '列表更多操作')
    const menuA11y = await cdp.evaluate(`(() => {
      const trigger = document.querySelector('[data-test="list-actions-menu"]')
      const menu = document.querySelector('[data-test="list-actions-overflow"]')
      const items = [...(menu?.querySelectorAll('[role="menuitem"]') ?? [])]
      return { expanded: trigger?.getAttribute('aria-expanded'), labels: items.map(el => el.textContent.trim()), icons: items.every(el => Boolean(el.querySelector('svg'))), focused: document.activeElement === items[0] }
    })()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    const endFocused = await cdp.evaluate(`document.activeElement?.textContent.trim() === 'AI 提取'`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
    const arrowFocused = await cdp.evaluate(`document.activeElement?.textContent.trim() === 'AI 提取'`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    const escapeRestores = await cdp.waitFor(`!document.querySelector('[data-test="list-actions-overflow"]') && document.activeElement?.getAttribute('data-test') === 'list-actions-menu'`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="list-actions-menu"]')`, '列表更多操作')
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    const tabExits = await cdp.waitFor(`!document.querySelector('[data-test="list-actions-overflow"]')`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="list-actions-menu"]')`, '列表更多操作')
    await cdp.evaluate(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
    const outsideCloses = await cdp.waitFor(`!document.querySelector('[data-test="list-actions-overflow"]')`, 500)
    check('列表更多菜单具备图标、ARIA 与完整键盘焦点', menuA11y.expanded === 'true' && menuA11y.labels.join(',') === '导入,AI 提取' && menuA11y.icons && menuA11y.focused && endFocused && arrowFocused && escapeRestores && tabExits && outsideCloses, JSON.stringify({ menuA11y, endFocused, arrowFocused, escapeRestores, tabExits, outsideCloses }))

    await requireClick(cdp, `document.querySelector('[data-test="list-actions-menu"]')`, '列表更多操作')
    await requireClick(cdp, `[...document.querySelectorAll('[data-test="list-actions-overflow"] [role="menuitem"]')].find(el => el.textContent.includes('导入'))`, '菜单导入')
    const importTriggered = await cdp.waitFor(`[...document.querySelectorAll('.modal h2')].some(el => el.textContent.includes('批量导入'))`, 500)
    await requireClick(cdp, `[...document.querySelectorAll('.modal [aria-label="关闭"]')].find(el => el.offsetParent)`, '导入关闭')
    const importClosed = await cdp.waitFor(`![...document.querySelectorAll('.modal h2')].some(el => el.textContent.includes('批量导入'))`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="list-actions-menu"]')`, '列表更多操作')
    await requireClick(cdp, `[...document.querySelectorAll('[data-test="list-actions-overflow"] [role="menuitem"]')].find(el => el.textContent.includes('AI 提取'))`, '菜单 AI 提取')
    const aiTriggered = await cdp.waitFor(`[...document.querySelectorAll('.modal h2')].some(el => el.textContent.includes('AI 提取'))`, 500)
    await requireClick(cdp, `[...document.querySelectorAll('.modal [aria-label="关闭"]')].find(el => el.offsetParent)`, 'AI 提取关闭')
    const aiClosed = await cdp.waitFor(`![...document.querySelectorAll('.modal h2')].some(el => el.textContent.includes('AI 提取'))`, 500)
    check('列表更多菜单操作真实触发并正规关闭导入与 AI 提取', importTriggered && importClosed && aiTriggered && aiClosed)

    await setListWidth(180)
    const narrow = await cdp.evaluate(`(() => {
      const row = document.querySelector('.action-row')?.getBoundingClientRect()
      const controls = [...document.querySelectorAll('.action-row > *')].filter(el => el.offsetParent).map(el => el.getBoundingClientRect())
      return {
        fits: Boolean(row) && controls.every(rect => rect.left >= row.left && rect.right <= row.right) && controls.every((rect, index) => index === 0 || rect.left >= controls[index - 1].right),
        primaryCount: document.querySelectorAll('.action-row .btn-primary').length,
        primaryText: document.querySelector('.action-row .btn-primary')?.textContent.trim()
      }
    })()`)
    check('窄宽列表操作不遮挡且新建是唯一主按钮', narrow.fits && narrow.primaryCount === 1 && narrow.primaryText === '新建', JSON.stringify(narrow))

    await setListWidth(320)
    await requireClick(cdp, `[...document.querySelectorAll('.cards .card')].find(el => el.textContent.includes('测试条目'))`, '测试条目')
    const editor = await cdp.evaluate(`(() => {
      const group = document.querySelector('[data-test="editor-action-group"]')
      const save = document.querySelector('[data-test="editor-save"]')
      return { group: Boolean(group), mode: Boolean(group?.querySelector('[aria-label="编辑模式"]')), properties: Boolean(group?.querySelector('[data-test="editor-properties-toggle"]')), more: Boolean(group?.querySelector('[data-test="editor-menu"]')), primaryCount: document.querySelectorAll('.editor .btn-primary').length, savePrimary: save?.classList.contains('btn-primary') }
    })()`)
    check('编辑、预览、属性与更多入口位于同一操作组', editor.group && editor.mode && editor.properties && editor.more, JSON.stringify(editor))
    check('编辑器保存仍是唯一主按钮', editor.primaryCount === 1 && editor.savePrimary, JSON.stringify(editor))
    await requireClick(cdp, `document.querySelector('[data-test="editor-menu"]')`, '编辑器更多操作')
    const editorMenuFocused = await cdp.evaluate(`document.activeElement?.textContent.trim() === '模板管理' && document.querySelector('[data-test="editor-menu"]')?.getAttribute('aria-expanded') === 'true'`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    const editorEndFocused = await cdp.evaluate(`document.activeElement?.textContent.trim() === '删除条目'`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    const editorEscapeRestores = await cdp.waitFor(`!document.querySelector('[aria-label="更多编辑器操作"]') && document.activeElement?.getAttribute('data-test') === 'editor-menu'`, 500)
    check('编辑器更多菜单支持首项聚焦、方向键与 Esc 还焦', editorMenuFocused && editorEndFocused && editorEscapeRestores, JSON.stringify({ editorMenuFocused, editorEndFocused, editorEscapeRestores }))
    check('渲染进程无异常或 console.error', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' / '))
  })
}
