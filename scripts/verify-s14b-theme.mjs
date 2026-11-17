/** 在真实窗口中检查主题切换、控件颜色、首帧和旧偏好迁移。 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { runThemeSurfaceChecks } from './verify-s14b-theme-surfaces.mjs'
import { contrast, luminance, overlay, toRgba, verifyColorMeasurements } from './verify-theme-colors.mjs'

const themeKey = 'second-brain:theme'
const palettes = {
  paper: ['#f2f3f5', '#fbfbfc', '#20242a', '#506780', 'light'],
  'neutral-dark': ['#111318', '#181b21', '#e4e7eb', '#8298b0', 'dark']
}

const readPalette = () => {
  const { style } = document.documentElement
  const read = () => {
    const css = getComputedStyle(document.documentElement)
    return ['--bg', '--panel', '--text', '--accent', 'color-scheme'].map(name => css.getPropertyValue(name).trim())
  }
  // 暂时还原 CSS 后备值，模拟主题模块应用内联变量之前。
  const active = read()
  const inline = style.cssText
  style.cssText = ''
  const fallback = read()
  style.cssText = inline
  return { active, fallback }
}

const readControls = rgba => {
  const root = getComputedStyle(document.documentElement)
  const button = getComputedStyle(document.getElementById('verify-theme-primary'))
  const box = document.getElementById('verify-theme-checkbox')
  const token = name => root.getPropertyValue(name).trim()
  const body = document.querySelector('.body-input')
  const selected = document.querySelector('.theme-card[aria-checked="true"]') ?? document.body
  const avatar = getComputedStyle(document.querySelector('.avatar'))
  const branch = document.querySelector('.side .tree .row.on')
  const currentBranch = document.querySelector('.crumbs .cur')
  return {
    panel: rgba(token('--panel')),
    text: rgba(token('--text')),
    muted: rgba(token('--muted')),
    dim: rgba(token('--dim')),
    accent: rgba(token('--accent')),
    accentLine: rgba(token('--accent-line')),
    derivedAccentLine: rgba(`color-mix(in srgb, ${token('--accent')} 50%, transparent)`),
    hover: rgba(token('--accent-hover')),
    derivedHover: rgba(`color-mix(in srgb, ${token('--accent')} 88%, ${token('--text')})`),
    onAccent: rgba(token('--on-accent')),
    buttonBg: rgba(button.backgroundColor),
    buttonText: rgba(button.color),
    buttonBorder: rgba(button.borderTopColor),
    selectedCardText: rgba(getComputedStyle(selected).color),
    selectedCardBg: rgba(getComputedStyle(selected).backgroundColor),
    checkboxBg: rgba(getComputedStyle(box).backgroundColor),
    checkboxTick: rgba(getComputedStyle(box, '::after').borderLeftColor),
    avatarBg: rgba(avatar.backgroundColor),
    avatarFg: rgba(avatar.color),
    branchBg: branch ? rgba(getComputedStyle(branch).backgroundColor) : [],
    branchFg: branch ? rgba(getComputedStyle(branch.querySelector('.name')).color) : [],
    currentBranchFg: currentBranch ? rgba(getComputedStyle(currentBranch).color) : [],
    statusColors: ['--ok', '--warn', '--danger'].map(name => rgba(token(name))),
    banners: ['warn', 'danger'].map(name => [rgba(token(`--${name}-fg`)), rgba(token(`--${name}-bg`))]),
    bodyBg: body ? rgba(getComputedStyle(body).backgroundColor) : []
  }
}

const equal = (left, right) => Array.isArray(left) && Array.isArray(right) && left.join() === right.join()

async function capture(send, key) {
  if (!process.argv.includes('--theme-screenshots')) return
  const { result } = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: false })
  const png = Buffer.from(result.data, 'base64')
  if (png.length > 100 * 1024) throw new Error(`截图超过 100KB：${key} (${png.length} B)`)
  const directory = new URL('../docs/assets/', import.meta.url)
  mkdirSync(directory, { recursive: true })
  writeFileSync(new URL(`s16-theme-${key}.png`, directory), png)
  console.log(`实拍 docs/assets/s16-theme-${key}.png — ${png.length} B`)
}

export async function runThemeChecks({ ev, send, sleep, check, waitFor }) {
  await verifyColorMeasurements(ev, check)
  await ev(`document.querySelector('[data-test="cat-look"]')?.click()`)
  await waitFor(`document.querySelector('.theme-card')`)

  const options = await ev(`(() => {
    const cards = [...document.querySelectorAll('.theme-card')]
    return {
      keys: cards.map(card => card.dataset.test),
      labels: cards.map(card => card.innerText.trim()),
      columns: getComputedStyle(cards[0].parentElement).gridTemplateColumns.split(' ').length
    }
  })()`)
  check('设置只提供纸白和中性暗色',
    equal(options.keys, ['theme-paper', 'theme-neutral-dark']) && equal(options.labels, ['纸白', '中性暗色']),
    options.labels.join(' / '))
  check('主题卡片分两列', options.columns === 2, String(options.columns))

  await ev(`(() => {
    const fixture = document.createElement('div')
    fixture.id = 'verify-theme-controls'
    fixture.style.position = 'fixed'
    fixture.style.left = '-1000px'
    fixture.innerHTML = '<button class="btn-primary" id="verify-theme-primary">保存</button><input type="checkbox" id="verify-theme-checkbox" checked>'
    document.body.append(fixture)
  })()`)
  await send('DOM.enable')
  await send('CSS.enable')
  const measure = () => ev(`(${readControls})((${toRgba})())`)

  for (const key of ['neutral-dark', 'paper']) {
    await ev(`document.querySelector('[data-test="theme-${key}"]')?.click()`)
    await sleep(300)
    const state = await ev(`({
      active: document.documentElement.dataset.theme,
      selected: document.querySelector('.theme-card[aria-checked="true"]')?.dataset.test,
      stored: localStorage.getItem(${JSON.stringify(themeKey)})
    })`)
    check(`切到「${key}」并记住选择`, state.active === key && state.selected === `theme-${key}` && state.stored === key, JSON.stringify(state))

    const palette = await ev(`(${readPalette})()`)
    check(`${key} 使用约定基色`, equal(palette.active, palettes[key]), palette.active.join(' / '))
    check('主题脚本加载前使用纸白', equal(palette.fallback, palettes.paper), palette.fallback.join(' / '))
    const colors = await measure()
    check(`${key} 半透明描边跟随强调色`, equal(colors.accentLine, colors.derivedAccentLine) && colors.accentLine[3] === 128)
    check(`${key} 主按钮使用强调色和相应文字色`,
      equal(colors.buttonBg, colors.accent) && equal(colors.buttonBorder, colors.accent) && equal(colors.buttonText, colors.onAccent))
    check(`${key} 选中复选框使用强调色和相应勾色`,
      equal(colors.checkboxBg, colors.accent) && equal(colors.checkboxTick, colors.onAccent) && contrast(colors.checkboxTick, colors.checkboxBg) >= 3)
    const cardContrast = contrast(colors.selectedCardText, overlay(colors.selectedCardBg, colors.panel))
    check(`${key} 面板文字和当前主题名对比度至少 4.5:1`,
      [colors.text, colors.muted, colors.dim].every(color => contrast(color, colors.panel) >= 4.5) &&
      cardContrast >= 4.5,
      [colors.text, colors.muted, colors.dim].map(color => contrast(color, colors.panel).toFixed(2)).join(' / ') +
      ` / 主题名 ${cardContrast.toFixed(2)}`)
    check(`${key} 正文框与面板分层且正文对比度至少 4.5:1`,
      (key === 'paper' ? -1 : 1) * (luminance(colors.bodyBg) - luminance(colors.panel)) > 0.01 &&
      contrast(colors.text, colors.bodyBg) >= 4.5)
    check(`${key} 角色头像与选中分支可读`,
      equal(colors.avatarBg, [189, 137, 160, 255]) && contrast(colors.avatarFg, colors.avatarBg) >= 4.5 &&
      contrast(colors.branchFg, overlay(colors.branchBg, colors.panel)) >= 4.5,
      `角色色 ${colors.avatarBg?.join() ?? 'invalid'} / 头像 ${contrast(colors.avatarFg, colors.avatarBg).toFixed(2)} / 分支 ${contrast(colors.branchFg, overlay(colors.branchBg, colors.panel)).toFixed(2)}`)
    const currentBranchContrast = contrast(colors.currentBranchFg, colors.panel)
    check(`${key} 当前分支名保留角色色且对比度至少 4.5:1`,
      currentBranchContrast >= 4.5 && !equal(colors.currentBranchFg, colors.text), currentBranchContrast.toFixed(2))
    const statusContrast = [
      ...colors.statusColors.map(color => contrast(color, colors.panel)),
      ...colors.banners.map(([fg, bg]) => contrast(fg, bg))
    ]
    check(`${key} 状态文字对比度至少 4.5:1`, statusContrast.every(ratio => ratio >= 4.5),
      statusContrast.map(ratio => ratio.toFixed(2)).join(' / '))

    const { result: { root } } = await send('DOM.getDocument')
    const { result: { nodeId } } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#verify-theme-primary' })
    const { result: { nodeId: checkboxId } } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#verify-theme-checkbox' })
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
    await send('CSS.forcePseudoState', { nodeId: checkboxId, forcedPseudoClasses: ['hover'] })
    await sleep(160)
    const hovered = await measure()
    check(`${key} 主按钮悬停使用主题悬停色`,
      equal(hovered.buttonBg, hovered.hover) && equal(hovered.buttonBorder, hovered.hover) &&
      equal(hovered.hover, colors.derivedHover) && !equal(hovered.hover, colors.accent), hovered.buttonBg?.join() ?? 'invalid')
    check(`${key} 选中复选框悬停使用主题悬停色`,
      equal(hovered.checkboxBg, hovered.hover) && contrast(hovered.checkboxTick, hovered.checkboxBg) >= 3)
    check(`${key} 主按钮默认和悬停文字对比度至少 4.5:1`,
      contrast(colors.buttonText, colors.buttonBg) >= 4.5 && contrast(hovered.buttonText, hovered.buttonBg) >= 4.5,
      `${contrast(colors.buttonText, colors.buttonBg).toFixed(2)} / ${contrast(hovered.buttonText, hovered.buttonBg).toFixed(2)}`)
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
    await send('CSS.forcePseudoState', { nodeId: checkboxId, forcedPseudoClasses: [] })
    await capture(send, key)
    await runThemeSurfaceChecks({ ev, send, sleep, check, waitFor }, key)
  }
  await ev(`document.getElementById('verify-theme-controls').remove()`)
}

export async function runThemeStartupChecks({ ev, send, check, reload }) {
  const { result: { identifier } } = await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const key = ${JSON.stringify(themeKey)}
      const probe = window.themeStartupProbe = { writes: [], themes: [] }
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function(name, value) {
        if (this === localStorage && name === key) probe.writes.push(value)
        return set.call(this, name, value)
      }
      new MutationObserver(records => {
        for (const record of records) probe.themes.push(record.oldValue)
      }).observe(document, { subtree: true, attributeFilter: ['data-theme'], attributeOldValue: true })
    })()`
  })
  const read = () => ev(`({
    stored: localStorage.getItem(${JSON.stringify(themeKey)}),
    active: document.documentElement.dataset.theme,
    ...window.themeStartupProbe
  })`)
  const startWith = async value => {
    await ev(`localStorage.setItem(${JSON.stringify(themeKey)}, ${JSON.stringify(value)})`)
    await reload()
    return read()
  }
  try {
    for (const legacy of ['warm', 'cool', 'forest']) {
      const state = await startWith(legacy)
      check(`旧偏好 ${legacy} 首次应用即为纸白并写回一次`,
        state.active === 'paper' && state.stored === 'paper' &&
        equal(state.writes, ['paper']) && state.themes.length === 1 && state.themes[0] === null,
        JSON.stringify(state))
    }
    await reload()
    const migrated = await read()
    check('重载纸白不重复写回迁移', migrated.active === 'paper' && migrated.stored === 'paper' && migrated.writes.length === 0, JSON.stringify(migrated))
    const persisted = await startWith('neutral-dark')
    check('已存中性暗色在启动时保留', persisted.active === 'neutral-dark' && persisted.writes.length === 0, JSON.stringify(persisted))
    const invalid = await startWith('invalid-theme')
    check('非法主题偏好安全回退纸白', invalid.active === 'paper' && invalid.writes.length === 0, JSON.stringify(invalid))
  } finally {
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  }
}
