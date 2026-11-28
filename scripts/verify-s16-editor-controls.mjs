const q = JSON.stringify
const select = (selector) => `document.querySelector(${q(selector)})`

async function checkSelectedOptionPaint(cdp, { check, pointAt }, label) {
  const selected = select('[role="listbox"] [role="option"][aria-selected="true"]')
  const paint = `(() => {
    const option = ${selected}
    const { backgroundColor, color } = getComputedStyle(option)
    return { colors: [backgroundColor, color], hovered: option.matches(':hover') }
  })()`
  const before = await cdp.evaluate(paint)
  await pointAt(cdp, selected)
  const hovered = await cdp.evaluate(paint)
  check(label, !before.hovered && hovered.hovered && q(hovered.colors) === q(before.colors), q({ before, hovered }))
}

async function verifyRoles(cdp, { click, pointAt, check, browseEntryBranch, title }) {
  await browseEntryBranch()
  await cdp.waitFor(`Boolean(${select('.side .card')})`)
  await click(cdp, select('.side .card'))
  await cdp.waitFor(`${select('.title-input')}?.value === ${q(title)}`)
  const roles = await cdp.evaluate(`({
    listPrimary: document.querySelectorAll('.action-row .btn-primary').length,
    editorPrimary: document.querySelectorAll('.ed-head .btn-primary').length,
    zoomBackground: getComputedStyle(${select('.ed-head .zoom-btn')}).backgroundColor,
    actions: [...document.querySelectorAll('.action-row button')].filter(el => el.offsetParent).map(el => el.textContent.trim()),
    sort: ${select('.sort-btn')}?.getAttribute('aria-pressed'),
    sortLabel: ${select('.sort-btn')}?.textContent.trim(),
    mode: [...document.querySelectorAll('.segmented[aria-label="编辑模式"] button')].map(el => [el.textContent.trim(), el.getAttribute('aria-pressed')]),
    status: [...document.querySelectorAll('.card .status-text')].map(el => el.tagName)
  })`)
  check('列表与编辑器各有一个主按钮且列表操作有文字',
    roles.listPrimary === 1 && roles.editorPrimary === 1 && q(roles.actions) === q(['导入', 'AI 提取', '新建']), q(roles))
  check('缩放复位按钮使用控件底色', Boolean(roles.zoomBackground && roles.zoomBackground !== 'rgba(0, 0, 0, 0)'))
  check('排序方向有文字和按下状态', roles.sort === 'true' && roles.sortLabel === '降序')
  if (roles.sort === 'true') {
    await click(cdp, select('.sort-btn'))
    check('可独立切换升降序', await cdp.evaluate(`${select('.sort-btn')}?.getAttribute('aria-pressed') === 'false' && ${select('.sort-btn')}?.textContent.trim() === '升序'`))
    await click(cdp, select('[aria-label="排序依据"]'))
    await checkSelectedOptionPaint(cdp, { check, pointAt }, '已选排序项悬停仍保留选中色')
    await click(cdp, `[...document.querySelectorAll('[role="listbox"] [role="option"]')].find(option => option.textContent.trim() === '标题')`)
    check('可直接选择排序依据', await cdp.evaluate(`${select('[aria-label="排序依据"]')}?.textContent.trim() === '标题'`))
  }
  check('编辑和预览组成明确的分段选择', q(roles.mode) === q([['编辑', 'true'], ['预览', 'false']]))
  if (roles.mode.length) {
    await click(cdp, select('.segmented[aria-label="编辑模式"] button:last-child'))
    check('切换预览更新正文内容及按下状态', await cdp.evaluate(`Boolean(${select('.editor .preview h3')}) &&
      ${select('.segmented[aria-label="编辑模式"] button:last-child')}?.getAttribute('aria-pressed') === 'true'`))
    await click(cdp, select('.segmented[aria-label="编辑模式"] button:first-child'))
  }
  check('时间和密级作为只读状态呈现', roles.status.length >= 2 && roles.status.every(tag => tag === 'SPAN'), q(roles.status))
  await cdp.evaluate(`(() => { const body = ${select('.body-input')}; body.value += '\\n\\n待核对。'; body.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  check('未保存状态使用文字或标记',
    await cdp.evaluate(`Boolean(${select('.ed-head span.status-text')}) && Boolean(${select('.tab span.dot.status-text')})`))
}

async function verifyNumberCombo(cdp, { click, pointAt, check }) {
  await click(cdp, select('.rail .nav-btn[title="设置"]'))
  const presets = select('[aria-label="字号预设值"]')
  await cdp.waitFor(`Boolean(${presets})`)
  await click(cdp, presets)
  await checkSelectedOptionPaint(cdp, { check, pointAt }, '已选数字预设悬停仍保留选中色')
  await click(cdp, presets)
  await click(cdp, select('[data-test="settings-sheet"] .x'))
}

export async function verifyEditorControls(cdp, checks) {
  await verifyRoles(cdp, checks)
  await verifyNumberCombo(cdp, checks)
}
