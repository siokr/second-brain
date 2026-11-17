/** 通过正常入口打开关系图和弹窗，检查实际绘制到各自背景上的文字。 */
import { contrast, overlay, toRgba } from './verify-theme-colors.mjs'

export async function runThemeSurfaceChecks({ ev, send, sleep, waitFor, check }, key) {
  const click = selector => ev(`document.querySelector(${JSON.stringify(selector)})?.click()`)
  await click('[data-test="settings-sheet"] .x')
  await click('.rail .nav-btn[data-nav="graph"]')
  if (!await waitFor(`document.querySelector('.graph .node.is-locked')`)) {
    check(`${key} 关系图包含真实锁定节点`, false)
  } else {
    const regular = '.graph .node:not(.is-role):not(.is-locked)'
    const probes = [
      ['角色标签', '.graph .node.is-role'],
      ['普通节点标签', regular],
      ['锁定节点标签', '.graph .node.is-locked']
    ]
    const read = selector => ev(`(() => {
      const rgba = ${toRgba}()
      const node = document.querySelector(${JSON.stringify(selector)})
      const box = getComputedStyle(node.querySelector(':scope > rect'))
      const graph = getComputedStyle(document.querySelector('.graph .canvas'))
      const text = getComputedStyle(node.querySelector(':scope > text'))
      const count = getComputedStyle(node.querySelector(':scope > .count'))
      const role = getComputedStyle(node).color
      const fill = rgba(box.fill)
      if (fill) fill[3] *= Number(box.opacity)
      return { text: rgba(text.fill), count: rgba(count.fill), fill, under: rgba(graph.backgroundColor), stroke: rgba(box.stroke), role: rgba(role) }
    })()`)
    const ratios = paint => {
      const background = overlay(paint.fill, paint.under)
      return [contrast(paint.text, background), contrast(paint.count, background)]
    }
    for (const [label, selector] of probes) {
      const paint = await read(selector)
      const [ratio, countRatio] = ratios(paint)
      check(`${key} 关系图${label}对比度至少 4.5:1`, ratio >= 4.5, ratio.toFixed(2))
      check(`${key} 关系图${label}旁的条目数对比度至少 4.5:1`, countRatio >= 4.5, countRatio.toFixed(2))
      if (label === '角色标签') {
        check(`${key} 关系图角色节点保留角色色描边`,
          paint.stroke?.join() === '189,137,160,255' && paint.stroke?.join() === paint.role?.join())
      }
    }
    const { result: { root } } = await send('DOM.getDocument')
    for (const [label, selector] of probes) {
      const { result: { nodeId } } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
      const beforeHover = await read(selector)
      await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
      try {
        const paint = await read(selector)
        const [ratio, countRatio] = ratios(paint)
        check(`${key} 关系图悬停${label}和条目数对比度至少 4.5:1`,
          ratio >= 4.5 && countRatio >= 4.5 && Boolean(paint.fill) && paint.fill.join() !== beforeHover.fill?.join(),
          `${ratio.toFixed(2)} / ${countRatio.toFixed(2)}`)
      } finally {
        await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
      }
    }
    const legend = await ev(`(() => {
      const rgba = ${toRgba}()
      const node = document.querySelector('.graph .legend')
      return {
        text: rgba(getComputedStyle(node.querySelector('li')).color),
        fill: rgba(getComputedStyle(node).backgroundColor),
        under: rgba(getComputedStyle(document.querySelector('.graph .canvas')).backgroundColor)
      }
    })()`)
    const ratio = contrast(legend.text, overlay(legend.fill, legend.under))
    check(`${key} 关系图图例对比度至少 4.5:1`, ratio >= 4.5, ratio.toFixed(2))
  }
  await click('.rail .nav-btn[data-nav="memory"]')
  const modalButton = expression => ev(`[...document.querySelectorAll('.modal button')].find(btn => btn.textContent.includes(${JSON.stringify(expression)}))?.click()`)
  const checkError = async (label, selector, message) => {
    const ready = await waitFor(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(message)})`, 4000)
    if (!ready) return check(`${key} ${label}对比度至少 4.5:1`, false, '未触发错误提示')
    const paint = await ev(`(() => {
      const rgba = ${toRgba}()
      const error = document.querySelector(${JSON.stringify(selector)})
      return { text: rgba(getComputedStyle(error).color), bg: rgba(getComputedStyle(error.closest('.modal')).backgroundColor) }
    })()`)
    const ratio = contrast(paint.text, paint.bg)
    check(`${key} ${label}对比度至少 4.5:1`, ratio >= 4.5, ratio.toFixed(2))
  }
  await click('[data-test="act-import"]')
  await waitFor(`document.querySelector('.modal')?.textContent.includes('继续处理')`)
  await modalButton('继续处理')
  await waitFor(`document.querySelector('.modal')?.textContent.includes('确认入库')`)
  await modalButton('确认入库')
  await checkError('导入错误文字', '.modal .error', '先勾选')
  await checkError('导入逐项错误文字', '.modal .meta .err', '验收用文件错误')
  await checkError('导入失败状态文字', '.modal .status.failed', '失败')
  await click('.modal .x')

  await click('[data-test="act-ai"]')
  await waitFor(`document.querySelector('.modal .input-text')`)
  // 跳过按钮的禁用属性，进入组件自己的空输入错误分支，不会发起 AI 请求。
  await ev(`(() => {
    const button = document.querySelector('.modal button.btn-primary')
    button?.removeAttribute('disabled')
    button?.click()
  })()`)
  await checkError('AI 提取错误文字', '.modal .error', '先贴一段文字')
  await click('.modal .x')
  await click('.rail .nav-btn[title="设置"]')
  await click('[data-test="cat-look"]')
  await sleep(150)
}
