import { join } from 'node:path'
import { withElectronFixture } from './electron-ui-fixture.mjs'

export async function verifyEditorTabs({ ROOT, openAppDatabase, check, seed, requireClick, requireInput, q }) {
  await withElectronFixture({
    root: ROOT,
    label: 's17-editor-tabs',
    seed: ({ userData }) => {
      const file = join(userData, 'second-brain.db')
      const seeded = seed(file)
      const app = openAppDatabase(file)
      try {
        const extraIds = []
        for (let index = 3; index <= 8; index += 1) {
          extraIds.push(app.repos.entries.create({
            primaryBranchId: seeded.branchId,
            roleIds: [seeded.roleId],
            title: `标签 ${index} 很长的标题`,
            bodyMd: ''
          }).id)
        }
        return { ...seeded, extraIds }
      } finally {
        app.close()
      }
    }
  }, async (cdp) => {
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 900,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false
    })
    if (!await cdp.waitFor(`document.querySelectorAll('.cards .card').length >= 8`, 1500)) {
      throw new Error('八个演示条目没有载入')
    }
    const opened = await cdp.evaluate(`(() => {
      const cards = [...document.querySelectorAll('.cards .card')].slice(0, 8)
      cards.forEach(card => card.click())
      return cards.length
    })()`)
    if (!await cdp.waitFor(`document.querySelectorAll('.tabs [role="tab"]').length === 8`, 1000)) {
      throw new Error(`八个标签没有打开（点击了 ${opened} 个）`)
    }
    await requireInput(cdp, `document.querySelector('.title-input')`, '有改动的标签', '编辑器标题')
    if (!await cdp.waitFor(`Boolean(document.querySelector('.tabs [aria-selected="true"] .dot'))`, 500)) {
      throw new Error('编辑后没有显示 dirty 点')
    }

    const surface = await cdp.evaluate(`(() => {
      const tabs = document.querySelector('.tabs')
      const all = [...document.querySelectorAll('.tabs [role="tab"]')]
      const active = all.find(tab => tab.getAttribute('aria-selected') === 'true')
      const inactive = all.find(tab => tab !== active)
      const activeStyle = active && getComputedStyle(active)
      const inactiveClose = inactive?.querySelector('.tab-x')
      const activeClose = active?.querySelector('.tab-x')
      return {
        overflow: Boolean(tabs && tabs.scrollWidth > tabs.clientWidth),
        border: activeStyle?.borderStyle,
        borderWidth: activeStyle?.borderWidth,
        activeBottom: activeStyle?.boxShadow ?? '',
        inactiveCloseOpacity: inactiveClose ? getComputedStyle(inactiveClose).opacity : null,
        activeCloseOpacity: activeClose ? getComputedStyle(activeClose).opacity : null,
        closeFocusable: inactiveClose?.getAttribute('tabindex') !== '-1',
        dirtyVisible: Boolean(active?.querySelector('.dot')),
        trigger: Boolean(document.querySelector('[data-test="all-tabs-trigger"]'))
      }
    })()`)
    check('八标签溢出时标签保持扁平且 active 仅底部强调', surface.overflow &&
      (surface.border === 'none' || surface.borderWidth === '0px') &&
      surface.activeBottom.includes('inset') && surface.activeBottom.includes('-2px'), JSON.stringify(surface))
    check('关闭按钮仅 active 可见且非活动关闭按钮仍可聚焦', surface.inactiveCloseOpacity === '0' &&
      surface.activeCloseOpacity === '1' && surface.closeFocusable, JSON.stringify(surface))
    check('dirty 标签保留可见状态点', surface.dirtyVisible, JSON.stringify(surface))
    check('滚动区后提供全部标签入口', surface.trigger, JSON.stringify(surface))

    await requireClick(cdp, `document.querySelector('.tabs [role="tab"]')`, '第一个标签')
    await cdp.waitFor(`document.querySelector('.tabs [role="tab"]')?.getAttribute('aria-selected') === 'true'`, 500)
    await cdp.evaluate(`document.querySelector('.tabs').scrollLeft = 0`)
    const lastTab = await cdp.evaluate(`document.querySelector('.tabs [role="tab"]:last-child')?.getAttribute('data-test')`)
    await requireClick(cdp, `document.querySelector('.tabs [role="tab"]:last-child')`, '最后一个标签')
    const scrolledToActive = await cdp.waitFor(`(() => {
      const tabs = document.querySelector('.tabs')
      const active = document.querySelector('.tabs [aria-selected="true"]')
      if (!tabs || !active) return false
      const outer = tabs.getBoundingClientRect()
      const inner = active.getBoundingClientRect()
      return inner.left >= outer.left - 1 && inner.right <= outer.right + 1
    })()`, 500)
    const scrollState = await cdp.evaluate(`(() => {
      const tabs = document.querySelector('.tabs')
      const active = document.querySelector('.tabs [aria-selected="true"]')
      const outer = tabs?.getBoundingClientRect()
      const inner = active?.getBoundingClientRect()
      return { lastTab: ${q(lastTab)}, scrollLeft: tabs?.scrollLeft, outerLeft: outer?.left, outerRight: outer?.right, innerLeft: inner?.left, innerRight: inner?.right }
    })()`)
    check('切换 active 标签会自动滚入视野', scrolledToActive, JSON.stringify(scrollState))

    await requireClick(cdp, `document.querySelector('[data-test="all-tabs-trigger"]')`, '全部标签入口')
    const menu = await cdp.evaluate(`(() => {
      const trigger = document.querySelector('[data-test="all-tabs-trigger"]')
      const items = [...document.querySelectorAll('[data-test="all-tabs-menu"] [role="menuitemradio"]')]
      return {
        triggerExpanded: trigger?.getAttribute('aria-expanded'),
        triggerControls: trigger?.getAttribute('aria-controls'),
        menuId: document.querySelector('[data-test="all-tabs-menu"]')?.id,
        count: items.length,
        dirtyCount: items.filter(item => item.querySelector('.dot')).length,
        dirtySemantics: items.every(item => item.querySelector('.dot') ? item.textContent.includes('未保存') || item.getAttribute('aria-label')?.includes('未保存') : true),
        oneActive: items.filter(item => item.getAttribute('aria-checked') === 'true').length === 1,
        focusedFirst: document.activeElement === items[0]
      }
    })()`)
    check('全部标签菜单列出八项并表达 active/dirty 语义', menu.count === 8 && menu.dirtyCount === 1 && menu.oneActive &&
      menu.triggerExpanded === 'true' && menu.triggerControls === menu.menuId && menu.dirtySemantics, JSON.stringify(menu))

    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    const endFocused = await cdp.evaluate(`document.activeElement === [...document.querySelectorAll('[data-test="all-tabs-menu"] [role="menuitemradio"]')].at(-1)`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    const enterActivated = await cdp.waitFor(`!document.querySelector('[data-test="all-tabs-menu"]') &&
      document.querySelector('.tabs [role="tab"]:last-child')?.getAttribute('aria-selected') === 'true'`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="all-tabs-trigger"]')`, '全部标签入口')
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    const spaceActivated = await cdp.waitFor(`!document.querySelector('[data-test="all-tabs-menu"]')`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="all-tabs-trigger"]')`, '全部标签入口')
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    const escapeRestored = await cdp.waitFor(`!document.querySelector('[data-test="all-tabs-menu"]') &&
      document.activeElement?.getAttribute('data-test') === 'all-tabs-trigger'`, 500)
    check('全部标签菜单支持方向/Home/End、Enter/Space 与 Esc 还焦', menu.focusedFirst && endFocused &&
      enterActivated && spaceActivated && escapeRestored, JSON.stringify({
        focusedFirst: menu.focusedFirst,
        endFocused,
        enterActivated,
        spaceActivated,
        escapeRestored
      }))
    check('渲染进程无异常或 console.error', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' / '))
  })
}
