/** 这个函数会序列化，由 Electron 渲染器执行其 CSS 解析。 */
export function toRgba() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  return value => {
    if (typeof value !== 'string' || !value.trim()) return null
    // 无效色会保留现有 fillStyle。用两个初始值避免把它误判成合法结果。
    context.fillStyle = '#010203'
    context.fillStyle = value
    const parsed = context.fillStyle
    context.fillStyle = '#040506'
    context.fillStyle = value
    if (context.fillStyle !== parsed) return null
    context.clearRect(0, 0, 1, 1)
    context.fillRect(0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data]
  }
}

function validColor(rgb) {
  return Array.isArray(rgb) && [3, 4].includes(rgb.length) &&
    [...rgb].every(channel => Number.isFinite(channel) && channel >= 0 && channel <= 255)
}

function opaque(rgb) {
  return validColor(rgb) && (rgb.length === 3 || rgb[3] === 255)
}

export function luminance(rgb) {
  if (!opaque(rgb)) return NaN
  return rgb.slice(0, 3).reduce((sum, channel, index) => {
    const s = channel / 255
    return sum + [0.2126, 0.7152, 0.0722][index] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4)
  }, 0)
}

export function contrast(a, b) {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  if (!Number.isFinite(dark) || !Number.isFinite(light)) return 0
  return (light + 0.05) / (dark + 0.05)
}

export function overlay(foreground, background) {
  if (!validColor(foreground) || foreground.length !== 4 || !opaque(background)) return null
  const alpha = foreground[3] / 255
  return foreground.slice(0, 3).map((channel, index) => channel * alpha + background[index] * (1 - alpha))
}

export async function verifyColorMeasurements(ev, check) {
  const result = await ev(`(() => {
    const rgba = ${toRgba}()
    return [rgba('#506780'), rgba('invalid-theme-color'), rgba('var(--absent-color)'), rgba('transparent'), rgba('')]
  })()`)
  check('无效 CSS 色明确返回 invalid，不能沿用前一个颜色',
    result[0]?.join() === '80,103,128,255' && result[1] === null && result[2] === null &&
    result[3]?.join() === '0,0,0,0' && result[4] === null, JSON.stringify(result))
  check('色彩合成拒绝缺失通道和非有限值',
    overlay([10, 20, 30], [20, 30, 40]) === null &&
    overlay(Array(4), [20, 30, 40]) === null &&
    overlay([10, 20, 30, 128], [20, NaN, 40]) === null)
  check('对比度拒绝缺失通道和非有限值',
    contrast([10, 20], [20, 30, 40]) === 0 &&
    contrast([10, 20, 30], [20, NaN, 40]) === 0 &&
    contrast([Infinity, 255, 255], [0, 0, 0]) === 0)
}
