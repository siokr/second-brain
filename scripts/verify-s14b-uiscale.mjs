/**
 * S14b 验收 · 字号与图标可调（D-S14b-5 / D-S14b-6）。
 *
 * 用户原话（两次）：
 * 「你添加的外观大小改变既然只能改变字体我就不说什么了，还只能选小中大…为何不是改字号呢?」
 * 「（图标）和字号分开调」——所以这里也验**两者互不干扰**。
 *
 * 这一节的判据是"等比"：改基准字号后，标题、元信息都要按同一比例变。
 * 只验"标题变大"是不够的 —— 写死 px 的那几处不会跟着变，
 * 而那种坏法在界面上非常显眼（一半变大一半没变）。
 *
 * 依赖由调用方注入：ev / sleep / check / waitFor / reload。
 */
const PROBE = `(() => {
  const size = (sel) => { const el = document.querySelector(sel); return el ? parseFloat(getComputedStyle(el).fontSize) : null }
  return {
    html: parseFloat(getComputedStyle(document.documentElement).fontSize),
    title: size('.title-input'),
    crumb: size('.crumbs'),
    navIcon: (() => {
      const el = document.querySelector('.rail .nav-btn .nav-icon')
      return el ? el.getBoundingClientRect().width : null
    })()
  }
})()`

/** 往设置面板第 index 个数字框里写一个值（等价于用户选中它） */
function setNumber(index, value) {
  return `(() => {
    const input = document.querySelectorAll('.num-combo .num')[${index}]
    if (!input) return
    input.value = '${value}'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('blur', { bubbles: true }))
  })()`
}

export async function runUiScaleChecks({ ev, sleep, check, waitFor, reload }) {
  /* 字号输入框在设置面板的「外观」分类里，先确保它开着 */
  await ev(`document.querySelector('.rail .nav-btn[title="设置"]')?.click()`)
  await waitFor(`document.querySelector('.num-combo .num') !== null`, 5000)

  const before = await ev(PROBE)
  check('基准字号是 13px', before?.html === 13, `${before?.html}px`)

  await ev(setNumber(0, 15))
  await sleep(400)
  const after = await ev(PROBE)

  check('字号设置改到 15px', after?.html === 15, `${before?.html} → ${after?.html}`)
  check(
    '标题按比例放大（15/13）',
    Math.abs(after.title / before.title - 15 / 13) < 0.02,
    `${before?.title} → ${after?.title}`
  )
  check(
    '元信息按比例放大（说明不是只有标题变）',
    Math.abs(after.crumb / before.crumb - 15 / 13) < 0.02,
    `${before?.crumb} → ${after?.crumb}`
  )

  /* 图标单独调，且不带动字号 */
  const iconBefore = after.navIcon
  await ev(setNumber(1, 22))
  await sleep(400)
  const iconAfter = await ev(PROBE)
  check(
    '图标大小独立于字号',
    Math.round(iconAfter?.navIcon) === 22,
    `${Math.round(iconBefore)} → ${Math.round(iconAfter?.navIcon)}`
  )
  check('改图标不会带动字号', iconAfter?.html === 15, `html 仍为 ${iconAfter?.html}px`)

  /* 刷新后还在（落 localStorage） */
  await reload()
  const afterReload = await ev(PROBE)
  check('刷新后字号仍是 15px', afterReload?.html === 15, `${afterReload?.html}px`)
  check('刷新后图标仍是 22px', Math.round(afterReload?.navIcon) === 22, `${Math.round(afterReload?.navIcon)}px`)

  /* 复位：不然后面的断言都在 15px 下量，基准对不上 */
  await ev(`document.querySelector('.rail .nav-btn[title="设置"]')?.click()`)
  await waitFor(`document.querySelector('.num-combo .num') !== null`, 5000)
  await ev(setNumber(0, 13))
  await sleep(250)
  await ev(setNumber(1, 17))
  await sleep(250)
  await ev(`document.querySelector('.sheet .x')?.click()`)
  await sleep(200)
}
