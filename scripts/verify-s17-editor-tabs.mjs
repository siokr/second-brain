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
      const inactiveClose = inactive?.closest('.tab')?.querySelector('.tab-x')
      const activeClose = active?.closest('.tab')?.querySelector('.tab-x')
      const panel = document.querySelector('[role="tabpanel"]')
      return {
        overflow: Boolean(tabs && tabs.scrollWidth > tabs.clientWidth),
        border: activeStyle?.borderStyle,
        borderWidth: activeStyle?.borderWidth,
        activeBottom: activeStyle?.boxShadow ?? '',
        inactiveCloseOpacity: inactiveClose ? getComputedStyle(inactiveClose).opacity : null,
        activeCloseOpacity: activeClose ? getComputedStyle(activeClose).opacity : null,
        closeFocusable: inactiveClose?.getAttribute('tabindex') !== '-1',
        dirtyVisible: Boolean(active?.querySelector('.dot')),
        trigger: Boolean(document.querySelector('[data-test="all-tabs-trigger"]')),
        tabsAreButtons: all.every(tab => tab instanceof HTMLButtonElement && !tab.querySelector('button')),
        oneTabStop: all.filter(tab => tab.getAttribute('tabindex') === '0').length === 1,
        panelLinked: Boolean(panel?.id && active?.getAttribute('aria-controls') === panel.id && panel.getAttribute('aria-labelledby') === active.id)
      }
    })()`)
    check('八标签溢出时标签保持扁平且 active 仅底部强调', surface.overflow &&
      (surface.border === 'none' || surface.borderWidth === '0px') &&
      surface.activeBottom.includes('inset') && surface.activeBottom.includes('-2px'), JSON.stringify(surface), 'S17-FLAT-TABS')
    check('关闭按钮仅 active 可见且非活动关闭按钮仍可聚焦', surface.inactiveCloseOpacity === '0' &&
      surface.activeCloseOpacity === '1' && surface.closeFocusable, JSON.stringify(surface))
    const closeFocused = await cdp.evaluate(`(() => {
      const close = [...document.querySelectorAll('.tabs .tab:not(.on) .tab-x')].reverse().find(button => !button.closest('.tab')?.querySelector('.dot'))
      close?.focus()
      return document.activeElement === close
    })()`)
    const closeFocusVisible = closeFocused && await cdp.waitFor(`getComputedStyle(document.activeElement).opacity === '1'`, 500)
    const hoverPoint = await cdp.evaluate(`(() => {
      const tab = [...document.querySelectorAll('.tabs .tab:not(.on)')].reverse().find(item => !item.querySelector('.dot'))
      document.querySelector('[data-test="all-tabs-trigger"]')?.focus()
      const rect = tab?.getBoundingClientRect()
      return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null
    })()`)
    if (hoverPoint) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverPoint.x, y: hoverPoint.y })
    const closeHoverVisible = await cdp.waitFor(`(() => { const close = [...document.querySelectorAll('.tabs .tab:not(.on) .tab-x')].reverse().find(button => !button.closest('.tab')?.querySelector('.dot')); return close && getComputedStyle(close).opacity === '1' })()`, 500)
    check('非活动关闭按钮在 focus-visible 与 hover 时显示', closeFocusVisible && closeHoverVisible,
      JSON.stringify({ closeFocusVisible, closeHoverVisible }))
    check('dirty 标签保留可见状态点', surface.dirtyVisible, JSON.stringify(surface))
    check('tablist 使用独立按钮、roving tabindex 并关联 tabpanel', surface.tabsAreButtons && surface.oneTabStop && surface.panelLinked, JSON.stringify(surface))
    check('滚动区后提供全部标签入口', surface.trigger, JSON.stringify(surface))

    const tabKeyboard = await cdp.evaluate(`(() => {
      const first = document.querySelector('.tabs [role="tab"]')
      first?.focus()
      return document.activeElement === first
    })()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    const tabEnd = await cdp.waitFor(`document.activeElement === [...document.querySelectorAll('.tabs [role="tab"]')].at(-1) && document.activeElement?.getAttribute('aria-selected') === 'true'`, 500)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
    const tabRight = await cdp.waitFor(`document.activeElement === document.querySelectorAll('.tabs [role="tab"]')[1] && document.activeElement?.getAttribute('aria-selected') === 'true'`, 500)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    const tabSpace = await cdp.waitFor(`document.activeElement === document.querySelector('.tabs [role="tab"]') && document.activeElement?.getAttribute('aria-selected') === 'true'`, 500)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    const tabEnter = await cdp.waitFor(`document.activeElement === document.querySelector('.tabs [role="tab"]') && document.activeElement?.getAttribute('aria-selected') === 'true'`, 500)
    check('tablist 支持 Left/Right/Home/End 与 Enter/Space 激活', tabKeyboard && tabEnd && tabRight && tabSpace && tabEnter)

    await requireClick(cdp, `document.querySelector('.tabs [role="tab"]')`, '第一个标签')
    await cdp.waitFor(`document.querySelector('.tabs [role="tab"]')?.getAttribute('aria-selected') === 'true'`, 500)
    await cdp.evaluate(`document.querySelector('.tabs').scrollLeft = 0`)
    const lastTab = await cdp.evaluate(`[...document.querySelectorAll('.tabs [role="tab"]')].at(-1)?.getAttribute('data-tab-id')`)
    await requireClick(cdp, `[...document.querySelectorAll('.tabs [role="tab"]')].at(-1)`, '最后一个标签')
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
        focusedFirst: document.activeElement === items[0],
        oneMenuTabStop: items.filter(item => item.getAttribute('tabindex') === '0').length === 1 && items[0]?.getAttribute('tabindex') === '0'
      }
    })()`)
    check('全部标签菜单列出八项并表达 active/dirty 语义', menu.count === 8 && menu.dirtyCount === 1 && menu.oneActive && menu.oneMenuTabStop &&
      menu.triggerExpanded === 'true' && menu.triggerControls === menu.menuId && menu.dirtySemantics, JSON.stringify(menu))

    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    const endFocused = await cdp.evaluate(`(() => { const items = [...document.querySelectorAll('[data-test="all-tabs-menu"] [role="menuitemradio"]')]; return document.activeElement === items.at(-1) && items.at(-1)?.getAttribute('tabindex') === '0' && items.filter(item => item.getAttribute('tabindex') === '0').length === 1 })()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    const enterActivated = await cdp.waitFor(`!document.querySelector('[data-test="all-tabs-menu"]') &&
      document.querySelectorAll('.tabs [role="tab"]')[1]?.getAttribute('aria-selected') === 'true' &&
      document.activeElement?.getAttribute('data-test') === 'all-tabs-trigger'`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="all-tabs-trigger"]')`, '全部标签入口')
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    const spaceActivated = await cdp.waitFor(`!document.querySelector('[data-test="all-tabs-menu"]') &&
      document.querySelectorAll('.tabs [role="tab"]')[6]?.getAttribute('aria-selected') === 'true' &&
      document.activeElement?.getAttribute('data-test') === 'all-tabs-trigger'`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="all-tabs-trigger"]')`, '全部标签入口')
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    const escapeRestored = await cdp.waitFor(`!document.querySelector('[data-test="all-tabs-menu"]') &&
      document.activeElement?.getAttribute('data-test') === 'all-tabs-trigger'`, 500)
    await cdp.evaluate(`(() => {
      const selector = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      const tabbable = [...document.querySelectorAll(selector)].filter(el => el.offsetParent !== null && !el.closest('[data-test="all-tabs-menu"]'))
      const trigger = document.querySelector('[data-test="all-tabs-trigger"]')
      const index = tabbable.indexOf(trigger)
      tabbable[index + 1]?.setAttribute('data-focus-probe', 'next')
      tabbable[index - 1]?.setAttribute('data-focus-probe', 'previous')
    })()`)
    await requireClick(cdp, `document.querySelector('[data-test="all-tabs-trigger"]')`, '全部标签入口')
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    const tabClosedMenu = await cdp.waitFor(`!document.querySelector('[data-test="all-tabs-menu"]') &&
      document.activeElement?.getAttribute('data-focus-probe') === 'next'`, 500)
    await requireClick(cdp, `document.querySelector('[data-test="all-tabs-trigger"]')`, '全部标签入口')
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 })
    const shiftTabClosedMenu = await cdp.waitFor(`!document.querySelector('[data-test="all-tabs-menu"]') &&
      document.activeElement?.getAttribute('data-focus-probe') === 'previous'`, 500)
    check('全部标签菜单支持方向/Home/End、Enter/Space 与 Esc 还焦', menu.focusedFirst && endFocused &&
      enterActivated && spaceActivated && escapeRestored && tabClosedMenu && shiftTabClosedMenu, JSON.stringify({
        focusedFirst: menu.focusedFirst,
        endFocused,
        enterActivated,
        spaceActivated,
        escapeRestored,
        tabClosedMenu,
        shiftTabClosedMenu
      }))
    const beforeClose = await cdp.evaluate(`document.querySelectorAll('.tabs [role="tab"]').length`)
    await cdp.evaluate(`[...document.querySelectorAll('.tabs .tab:not(.on) .tab-x')].find(button => !button.closest('.tab')?.querySelector('.dot'))?.focus()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    const keyboardClosed = await cdp.waitFor(`document.querySelectorAll('.tabs [role="tab"]').length === ${beforeClose - 1}`, 500)
    const closeState = await cdp.evaluate(`({ count: document.querySelectorAll('.tabs [role="tab"]').length,
      focused: document.activeElement?.id || null, active: document.querySelector('.tabs [aria-selected="true"]')?.id || null,
      asking: Boolean(document.querySelector('[data-test="tab-close-ask"]')) })`)
    check('关闭按钮可由键盘实际关闭标签并把焦点交给 active tab', beforeClose === 8 && keyboardClosed &&
      closeState.focused?.startsWith('editor-tab-') && closeState.focused === closeState.active, JSON.stringify({ beforeClose, keyboardClosed, closeState }))
    check('渲染进程无异常或 console.error', cdp.consoleErrors.length === 0, cdp.consoleErrors.join(' / '))
  })
}
