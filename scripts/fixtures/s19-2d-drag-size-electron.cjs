const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')

const resultFile = process.argv.find(arg => arg.startsWith('--result-file='))?.slice('--result-file='.length)
const screenshotFile = process.argv.find(arg => arg.startsWith('--screenshot-file='))?.slice('--screenshot-file='.length)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.commandLine.appendSwitch('force-device-scale-factor', '1')
let stage = 'boot'

function nodeMetrics(image, point) {
  const { width, height } = image.getSize(), pixels = image.toBitmap()
  const sample = (x, y) => {
    const offset = (Math.round(y) * width + Math.round(x)) * 4
    return [pixels[offset + 2], pixels[offset + 1], pixels[offset]]
  }
  const target = sample(point.x, point.y)
  const background = sample(2, 2)
  const matches = (x, y) => sample(x, y).reduce((sum, value, channel) => sum + Math.abs(value - target[channel]), 0) <= 42
  let area = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let y = Math.round(point.y) - 24; y <= Math.round(point.y) + 24; y += 1) {
    for (let x = Math.round(point.x) - 24; x <= Math.round(point.x) + 24; x += 1) {
      if ((x - point.x) ** 2 + (y - point.y) ** 2 > 24 ** 2 || !matches(x, y)) continue
      area += 1; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
    }
  }
  return { area, width: maxX - minX + 1, height: maxY - minY + 1, target, background, point }
}

app.whenReady().then(async () => {
  stage = 'create-window'
  const win = new BrowserWindow({
    show: false, width: 1200, height: 760,
    webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: ['--renderer=2d'] }
  })
  const wc = win.webContents
  await wc.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  stage = 'loaded'
  wc.debugger.attach('1.3')
  const js = source => wc.executeJavaScript(source)
  const until = async (source, timeout = 10000) => {
    const end = Date.now() + timeout
    while (Date.now() < end) { if (await js(`Boolean(${source})`)) return true; await wait(40) }
    return false
  }
  const mouse = (type, x, y, extra = {}) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, ...extra })
  const center = async () => {
    if (!await until(`document.querySelector('.force-graph[data-label-phase="dom"] [data-graph-node-id="branch:b1"]')`, 15000)) throw new Error('branch label did not settle')
    return js(`(()=>{const label=document.querySelector('[data-graph-node-id="branch:b1"]'),host=label.parentElement.getBoundingClientRect(),canvas=document.querySelector('.force-graph canvas').getBoundingClientRect();return {page:{x:host.left+parseFloat(label.style.left),y:host.top+parseFloat(label.style.top)},canvas:{x:host.left+parseFloat(label.style.left)-canvas.left,y:host.top+parseFloat(label.style.top)-canvas.top},rect:{x:Math.floor(canvas.left),y:Math.floor(canvas.top),width:Math.ceil(canvas.width),height:Math.ceil(canvas.height)}}})()`)
  }
  const measure = async () => {
    await until(`document.querySelector('.force-graph[data-label-phase="dom"] [data-graph-node-id="branch:b1"]')`)
    const location = await center()
    await js(`document.querySelectorAll('.node-label').forEach(label=>label.style.visibility='hidden')`)
    await wait(30)
    let metrics = nodeMetrics(await wc.capturePage(location.rect), location.canvas)
    for (let retry = 0; retry < 20 && metrics.target.reduce((sum, value, channel) => sum + Math.abs(value - metrics.background[channel]), 0) < 45; retry += 1) {
      await wait(50); metrics = nodeMetrics(await wc.capturePage(location.rect), location.canvas)
    }
    /* 连抓两帧一致才采用：偶尔撞上重绘中的半帧，节点面积会忽大忽小。 */
    for (let retry = 0; retry < 6; retry += 1) {
      await wait(60)
      const again = nodeMetrics(await wc.capturePage(location.rect), location.canvas)
      if (again.area === metrics.area && again.width === metrics.width && again.height === metrics.height) break
      metrics = again
    }
    await js(`document.querySelectorAll('.node-label').forEach(label=>label.style.visibility='visible')`)
    return metrics
  }
  const drag = async (from, to) => {
    await mouse('mouseMoved', from.x, from.y)
    await mouse('mousePressed', from.x, from.y, { button: 'left', buttons: 1, clickCount: 1 })
    for (const progress of [.3, .65, 1]) {
      await mouse('mouseMoved', from.x + (to.x - from.x) * progress, from.y + (to.y - from.y) * progress, { button: 'left', buttons: 1 })
      await wait(35)
    }
    await mouse('mouseReleased', to.x, to.y, { button: 'left', buttons: 0, clickCount: 1 })
    await wait(260)
  }

  await wait(300)
  await js(`document.querySelector('[data-nav="graph"]').click()`)
  stage = 'opened-graph'
  if (!await until(`document.querySelector('.force-graph[data-label-phase="dom"] [data-graph-node-id="branch:b1"]')`, 15000)) throw new Error('2D force graph did not settle')
  const measurements = [{ step: 0, ...(await measure()) }]
  stage = 'baseline'
  const deltas = [[34, 18], [-28, 24], [31, -22], [-25, -20]]
  for (let index = 0; index < deltas.length; index += 1) {
    stage = `drag-${index + 1}-center`
    const before = (await center()).page, [dx, dy] = deltas[index]
    await js(`document.querySelectorAll('.node-label').forEach(label=>label.style.pointerEvents='none')`)
    stage = `drag-${index + 1}-input`
    await drag(before, { x: before.x + dx, y: before.y + dy })
    await js(`document.querySelectorAll('.node-label').forEach(label=>label.style.pointerEvents='')`)
    stage = `drag-${index + 1}-measure`
    measurements.push({ step: index + 1, ...(await measure()) })
  }
  await center()
  const selected = await js(`document.querySelector('[data-graph-node-id="branch:b1"]')?.classList.contains('selected')`)
  const fixed = await js(`document.querySelector('[data-graph-node-id="branch:b1"]')?.dataset.graphFixed`)
  if (screenshotFile) { mkdirSync(dirname(screenshotFile), { recursive: true }); writeFileSync(screenshotFile, (await wc.capturePage()).toPNG()) }
  writeFileSync(resultFile, JSON.stringify({ measurements, selected, fixed, errors: await js(`window.__errors`) }))
  win.destroy(); process.exit(0)
}).catch(error => { console.error(`stage=${stage}`, error); app.exit(1) })
