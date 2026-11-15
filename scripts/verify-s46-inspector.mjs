const TOGGLE = '[data-test="inspector-toggle"]'
const MEASURE = `(() => {
  const inspector = document.querySelector('.inspector')
  const center = document.querySelector('.center')
  const editor = document.querySelector('.editor')
  const head = editor.querySelector('.ed-head')
  const title = head.querySelector('.title-input').getBoundingClientRect()
  const editorBox = editor.getBoundingClientRect()
  const inspectorBox = inspector?.getBoundingClientRect()
  const overflows = ['.editor', '.ed-head', '.ed-meta', '.inspector'].map(selector => {
    const el = document.querySelector(selector)
    return { selector, client: el.clientWidth, scroll: el.scrollWidth }
  })
  return {
    position: inspector && getComputedStyle(inspector).position,
    padding: parseFloat(getComputedStyle(center).paddingRight),
    editor: editorBox.width,
    inspector: inspectorBox?.width ?? 0,
    gap: inspectorBox ? Math.round(inspectorBox.left - editorBox.right) : null,
    title: title.width,
    reachable: [...head.querySelectorAll('button')].every(button => {
      const rect = button.getBoundingClientRect()
      return rect.left >= editorBox.left && rect.right <= editorBox.right + 1
    }),
    railExpanded: document.querySelector('[data-test="nav-toggle"]').getAttribute('aria-expanded') === 'true',
    overflows
  }
})()`

export async function runInspectorChecks({ ev, sleep, check, viewport, key }) {
  await ev(`document.querySelector('.card')?.click()`)
  await sleep(700)
  const canOpen = await ev(`(() => {
    const button = document.querySelector('${TOGGLE}')
    if (!button || button.disabled) return false
    button.click()
    return true
  })()`)
  check('inspector 开关可点（有选中条目）', canOpen)
  if (!canOpen) return

  const collapsed = await ev(MEASURE)
  check('1280 导航收起且检查器打开：编辑器 ≥600px', !collapsed.railExpanded && collapsed.editor >= 600, `${collapsed.editor}px`)
  await ev(`document.querySelector('[data-test="nav-toggle"]').click()`)

  for (const [width, minimum] of [[1280, 480], [960, 280]]) {
    await viewport(width, 700)
    const layout = await ev(MEASURE)
    check(`${width} 导航展开且检查器打开：编辑器 ≥${minimum}px`, layout.railExpanded && layout.editor >= minimum, `${layout.editor}px`)
    check(`${width} 检查器完整让出宽度`, layout.position === 'absolute' && layout.inspector >= 200 && layout.inspector <= 300 && Math.abs(layout.inspector - layout.padding) <= 1 && layout.gap !== null && Math.abs(layout.gap) <= 1, `检查器 ${layout.inspector}px / 让出 ${layout.padding}px / 间隙 ${layout.gap}px`)
    check(`${width} 导航展开且检查器打开：编辑器与检查器无局部横向溢出`, layout.overflows.every(box => box.scroll <= box.client + 1) && layout.title >= 48 && layout.reachable, JSON.stringify(layout))
  }

  await viewport(960, 640)
  await ev(`document.querySelector('[data-test="editor-menu"]').click()`)
  const menu = await ev(`(() => {
    const rect = document.querySelector('.editor .menu[role="menu"]')?.getBoundingClientRect()
    const editor = document.querySelector('.editor').getBoundingClientRect()
    const sidebar = document.querySelector('.side').getBoundingClientRect()
    return rect ? { menu: rect.toJSON(), editor: editor.toJSON(), sidebarRight: sidebar.right, width: innerWidth, height: innerHeight } : null
  })()`)
  check('960×640 检查器打开时更多菜单位于编辑器和视口内', Boolean(menu && menu.menu.width > 0 && menu.menu.height > 0 && menu.menu.left >= Math.max(0, menu.editor.left, menu.sidebarRight) && menu.menu.right <= Math.min(menu.editor.right, menu.width) && menu.menu.top >= 0 && menu.menu.bottom <= menu.height), JSON.stringify(menu))
  await ev(`document.querySelector('[data-test="editor-menu"]').click()`)

  await ev(`document.querySelector('.inspector .insp-head .close')?.focus?.()`)
  await key('Escape', { vk: 27 })
  await sleep(300)
  const closed = await ev(`({
    gone: !document.querySelector('.inspector'),
    focus: document.activeElement?.getAttribute('data-test')
  })`)
  check('Esc 关闭 inspector', closed.gone === true)
  check('关闭后焦点回 inspector 开关', closed.focus === 'inspector-toggle', String(closed.focus))
  await viewport(1280, 860)
}
