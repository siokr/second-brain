import { join } from 'node:path'
import { withElectronFixture } from './electron-ui-fixture.mjs'

export async function verifyResponsiveActions({ ROOT, seed, check, requireClick }) {
  await withElectronFixture({
    root: ROOT,
    label: 's17-responsive-actions',
    seed: ({ userData }) => seed(join(userData, 'second-brain.db'))
  }, async (cdp) => {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    const resize = (width) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 820, deviceScaleFactor: 1, mobile: false })
    await resize(1280)
    if (!await cdp.waitFor(`Boolean(document.querySelector('[data-test="act-new"]'))`, 1500)) throw new Error('列表操作没有载入')
    const wide = await cdp.evaluate(`(() => ({
      direct: ['act-import', 'act-ai', 'act-new'].filter(id => document.querySelector('[data-test="' + id + '"]')?.offsetParent).length,
      labels: [...document.querySelectorAll('.action-row > button')].filter(el => el.offsetParent).map(el => el.textContent.trim()),
      primaryCount: document.querySelectorAll('.action-row .btn-primary').length,
      primaryText: document.querySelector('.action-row .btn-primary')?.textContent.trim(),
      overflow: Boolean(document.querySelector('[data-test="list-actions-menu"]')?.offsetParent)
    }))()`)

    await resize(960)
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
    check('列表中宽仅保留文字新建且它是唯一主按钮', medium.newText === '新建' && medium.importHidden && medium.aiHidden && medium.primaryCount === 1 && medium.primaryText === '新建' && medium.overflow, JSON.stringify(medium))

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

    await resize(720)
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

    await resize(1280)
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
