/**
 * S14b 验收 · #3 主题色。
 *
 * 拆出来的理由：这一节的排查方式是"切主题 → 量十几个 CSS 变量 → 看有没有
 * 哪个还是旧值"，和主脚本量控件外观的方式不同。
 *
 * 依赖由调用方注入：ev / sleep / check / waitFor。
 */
export async function runThemeChecks({ ev, sleep, check, waitFor }) {
  /*
   * 用户原话（一星）：「界面主题单一容易视觉疲劳」。
   *
   * 这里不只验"有四个按钮"，而是验三件真正会翻车的事：
   * ① 切主题后基础色真的变了 ② **派生色也跟着变**（换 --accent 忘了 rgba 变体
   * 会留下满屏金色残影）③ 亮色主题的正文控件和面板要能区分开。
   */
  await ev(`document.querySelector('[data-test="cat-look"]')?.click()`)
  await sleep(350)

  const cards = await ev(`[...document.querySelectorAll('.theme-card')].map((c) => c.innerText.trim())`)
  check('设置里有 4 个主题', cards.length === 4, cards.join(' / '))
  check('主题是 暖金 / 冷蓝 / 墨绿 / 纸白', cards.join(',') === '暖金,冷蓝,墨绿,纸白', cards.join(','))

  const readVars = `(() => {
    const cs = getComputedStyle(document.documentElement)
    const get = (name) => cs.getPropertyValue(name).trim()
    return {
      theme: document.documentElement.dataset.theme,
      bg: get('--bg'),
      panel: get('--panel'),
      accent: get('--accent'),
      accentLine: get('--accent-line'),
      ctl: get('--ctl-bg'),
      ctlBox: get('--ctl-box'),
      body: (() => { const el = document.querySelector('.body-input, textarea'); return el ? getComputedStyle(el).backgroundColor : 'none' })()
    }
  })()`

  /* 逐个切过去，量基础色与派生色 */
  const measured = {}
  for (const key of ['warm', 'cool', 'forest', 'paper']) {
    await ev(`document.querySelector('[data-test="theme-${key}"]')?.click()`)
    await sleep(420)
    measured[key] = await ev(readVars)
    check(`切到「${key}」主题生效`, measured[key]?.theme === key, measured[key]?.theme ?? '未变')
  }

  /* 四个主题的底色必须各不相同 —— 否则"四个按钮"是假的 */
  const bgs = ['warm', 'cool', 'forest', 'paper'].map((key) => measured[key]?.bg)
  check('四个主题的底色互不相同', new Set(bgs).size === 4, bgs.join(' / '))

  /* 派生色必须跟着走：这是这一节最重要的一条 */
  const accentLines = ['warm', 'cool', 'forest', 'paper'].map((key) => measured[key]?.accentLine)
  check(
    'accent 的透明变体也跟着主题变（不留残影）',
    new Set(accentLines).size === 4,
    accentLines.map((v) => (v ?? '').slice(0, 24)).join(' | ')
  )

  /*
   * 亮色主题：正文框必须比面板沉，否则白底叠白底、编辑区边界消失。
   * 这里用「亮度换算」比较 —— 直接比 rgb 字符串比不出来。
   */
  await ev(`document.querySelector('[data-test="theme-paper"]')?.click()`)
  await sleep(420)
  const paperLight = await ev(`(() => {
    const lum = (value) => {
      if (!value) return null
      let r = null, g = null, b = null
      if (value.startsWith('#')) {
        /* #rrggbb → 0..1 */
        const hex = value.slice(1)
        r = parseInt(hex.slice(0, 2), 16) / 255
        g = parseInt(hex.slice(2, 4), 16) / 255
        b = parseInt(hex.slice(4, 6), 16) / 255
      } else {
        const m = value.match(/[\\d.]+/g)
        if (!m || m.length < 3) return null
        const n = m.slice(0, 3).map(Number)
        /* color(srgb r g b) 是 0..1；rgb() 是 0..255 */
        const scale = n.some((v) => v > 1) ? 255 : 1
        r = n[0] / scale; g = n[1] / scale; b = n[2] / scale
      }
      return r * 0.299 + g * 0.587 + b * 0.114
    }
    const panelRaw = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim()
    const el = document.querySelector('.body-input, textarea')
    const bodyRaw = el ? getComputedStyle(el).backgroundColor : null
    return { panelLum: lum(panelRaw), bodyLum: lum(bodyRaw), panelRaw, bodyRaw }
  })()`)
  check(
    '纸白主题下正文框比面板暗（编辑区边界可见）',
    paperLight.bodyLum !== null && paperLight.panelLum !== null && paperLight.bodyLum < paperLight.panelLum - 0.01,
    `面板 ${(paperLight.panelLum ?? 0).toFixed(3)} / 正文 ${(paperLight.bodyLum ?? 0).toFixed(3)}`
  )

  /* 切回暖金，避免影响后续断言 */
  await ev(`document.querySelector('[data-test="theme-warm"]')?.click()`)
  await sleep(300)
  const back = await ev(`document.documentElement.dataset.theme`)
  check('能切回暖金', back === 'warm', back)
}
