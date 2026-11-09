/**
 * S14b 验收 · #10 设置分类。
 *
 * 拆出来的理由：这一节验的是"分类切换对不对、每类里是不是该有的控件"，
 * 排查方式是逐个点分类看 pane 内容，和主脚本量样式的方式不同。
 *
 * 依赖由调用方注入：ev / sleep / check / waitFor。
 */
export async function runSettingsCategoryChecks({ ev, sleep, check, waitFor }) {
  /*
   * 用户原话：「建议现在就做好模块的分类，不然以后功能多了就十分乱」。
   * 所以不只验"有分类"，而是验：①四个分类都在 ②点每个只显示它自己的内容
   * ③切换不串味（点 AI 看不到字号框）。
   */
  const cats = await ev(`[...document.querySelectorAll('.cats .cat')].map((c) => c.innerText.trim())`)
  check('设置分为 4 类', cats.length === 4, cats.join(' / '))
  check('分类是 外观 / AI / 数据 / 关于', cats.join(',') === '外观,AI,数据,关于', cats.join(','))

  const initial = await ev(`(() => ({
    on: document.querySelector('.cats .cat.on')?.innerText.trim() ?? '',
    hasFont: Boolean(document.querySelector('.pane .num-combo'))
  }))()`)
  check('打开时默认停在外观', initial.on === '外观', initial.on)
  check('外观分类里有字号 / 图标两个数字框', initial.hasFont === true)

  /* 切到 AI：应当出现供应商下拉，且没有字号框（不串味） */
  await ev(`document.querySelector('[data-test="cat-ai"]')?.click()`)
  await sleep(350)
  const ai = await ev(`(() => ({
    on: document.querySelector('.cats .cat.on')?.innerText.trim() ?? '',
    hasProvider: [...document.querySelectorAll('.pane .is-pill .trigger, .pane .select-wrap')].length > 0,
    hasFont: Boolean(document.querySelector('.pane .num-combo')),
    text: document.querySelector('.pane')?.innerText ?? ''
  }))()`)
  check('点「AI」切过去', ai.on === 'AI', ai.on)
  check('AI 分类里有供应商下拉', ai.hasProvider === true)
  check('切到 AI 后看不到字号框（分类不串味）', ai.hasFont === false)
  check('AI 分类里有接口地址与 API key', /接口地址/.test(ai.text) && /API key/.test(ai.text))

  /* 切到数据：应当出现真源库与只读镜像 */
  await ev(`document.querySelector('[data-test="cat-data"]')?.click()`)
  await sleep(350)
  const data = await ev(`(() => ({
    on: document.querySelector('.cats .cat.on')?.innerText.trim() ?? '',
    text: document.querySelector('.pane')?.innerText ?? ''
  }))()`)
  check('点「数据」切过去', data.on === '数据', data.on)
  check('数据分类里有真源库与只读镜像', /真源库/.test(data.text) && /只读镜像/.test(data.text))

  /* 切到关于：应当是版本信息，且没有表单控件 */
  await ev(`document.querySelector('[data-test="cat-about"]')?.click()`)
  await sleep(350)
  const about = await ev(`(() => ({
    on: document.querySelector('.cats .cat.on')?.innerText.trim() ?? '',
    hasVersion: Boolean(document.querySelector('.pane .kv')),
    hasInput: document.querySelectorAll('.pane input').length
  }))()`)
  check('点「关于」切过去', about.on === '关于', about.on)
  check('关于分类里是版本表', about.hasVersion === true)
  check('关于分类里没有表单控件', about.hasInput === 0, `${about.hasInput} 个 input`)

  /* 关掉再打开应当回到「外观」—— 最常被打开就是为了调字号 */
  await ev(`document.querySelector('.sheet .x')?.click()`)
  await sleep(300)
  await ev(`document.querySelector('.rail .nav-btn[title="设置"]')?.click()`)
  const reopened = await waitFor(`document.querySelector('.sheet .cats .cat.on') !== null`, 5000)
  const backTo = await ev(`document.querySelector('.cats .cat.on')?.innerText.trim() ?? ''`)
  check('重新打开设置回到「外观」', reopened === true && backTo === '外观', backTo)
}
