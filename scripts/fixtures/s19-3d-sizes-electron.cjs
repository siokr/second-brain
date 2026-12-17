const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const resultFile = process.argv.find(arg => arg.startsWith('--result-file='))?.slice('--result-file='.length)
const screenshotDir = process.argv.find(arg => arg.startsWith('--screenshot-dir='))?.slice('--screenshot-dir='.length)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.commandLine.appendSwitch('force-device-scale-factor', '1')

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

function nodeMetrics(image, points) {
  const { width, height } = image.getSize()
  const pixels = image.getBitmap()
  const corners = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]
  const background = [0, 1, 2].map(channel => median(corners.map(([x, y]) => pixels[(y * width + x) * 4 + channel])))
  const changed = (x, y) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return false
    const offset = (y * width + x) * 4
    return Math.abs(pixels[offset] - background[0]) + Math.abs(pixels[offset + 1] - background[1]) + Math.abs(pixels[offset + 2] - background[2]) > 45
  }
  let scenePixels = 0
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (changed(x, y)) scenePixels += 1
  const nodes = points.map(point => {
    const buckets = new Map()
    for (let y = Math.round(point.y) - 2; y <= Math.round(point.y) + 2; y += 1) {
      for (let x = Math.round(point.x) - 2; x <= Math.round(point.x) + 2; x += 1) {
        if (!changed(x, y)) continue
        const offset = (y * width + x) * 4
        const color = [pixels[offset], pixels[offset + 1], pixels[offset + 2]]
        const key = color.map(channel => Math.round(channel / 8)).join(',')
        const bucket = buckets.get(key) ?? { colors: [], count: 0 }
        bucket.colors.push(color); bucket.count += 1; buckets.set(key, bucket)
      }
    }
    const dominant = [...buckets.values()].sort((a, b) => b.count - a.count)[0]
    const target = dominant
      ? [0, 1, 2].map(channel => Math.round(dominant.colors.reduce((sum, color) => sum + color[channel], 0) / dominant.colors.length))
      : background
    const nodePixel = (x, y) => {
      if (!changed(x, y)) return false
      const offset = (y * width + x) * 4
      return Math.abs(pixels[offset] - target[0]) + Math.abs(pixels[offset + 1] - target[1]) + Math.abs(pixels[offset + 2] - target[2]) <= 45
    }
    let area = 0
    for (let y = Math.round(point.y) - 20; y <= Math.round(point.y) + 20; y += 1) {
      for (let x = Math.round(point.x) - 20; x <= Math.round(point.x) + 20; x += 1) {
        if ((x - point.x) ** 2 + (y - point.y) ** 2 <= 20 ** 2 && nodePixel(x, y)) area += 1
      }
    }
    const extents = []
    for (let index = 0; index < 24; index += 1) {
      const angle = index * Math.PI * 2 / 24
      let extent = 0, misses = 0
      for (let distance = 0; distance <= 20; distance += .5) {
        const x = Math.round(point.x + Math.cos(angle) * distance)
        const y = Math.round(point.y + Math.sin(angle) * distance)
        if (nodePixel(x, y)) { extent = distance; misses = 0 } else if (++misses >= 2) break
      }
      extents.push(extent)
    }
    return { id: point.id, area, diameter: Number((median(extents) * 2).toFixed(1)), target: target.slice().reverse(), point }
  })
  return {
    background: background.slice().reverse(),
    scenePixels,
    nodes,
    medianArea: median(nodes.map(node => node.area)),
    medianDiameter: median(nodes.map(node => node.diameter))
  }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 760,
    webPreferences: {
      contextIsolation: false,
      backgroundThrottling: false,
      preload: join(__dirname, 's17-graph-ui-preload.cjs'),
      additionalArguments: ['--renderer=3d']
    }
  })
  const wc = win.webContents
  await wc.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  wc.debugger.attach('1.3')
  const js = source => wc.executeJavaScript(source)
  const until = async (source, timeout = 10000) => {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      if (await js(`Boolean(${source})`)) return true
      await wait(40)
    }
    return false
  }
  const mouse = (type, x, y, extra = {}) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, ...extra })
  const drag = async (from, to) => {
    await mouse('mousePressed', from.x, from.y, { button: 'left', buttons: 1, clickCount: 1 })
    for (const progress of [.35, .7, 1]) {
      await mouse('mouseMoved', from.x + (to.x - from.x) * progress, from.y + (to.y - from.y) * progress, { button: 'left', buttons: 1 })
      await wait(35)
    }
    await mouse('mouseReleased', to.x, to.y, { button: 'left', buttons: 0, clickCount: 1 })
    await wait(180)
  }
  const choose = async (text, delay = 500) => {
    await js(`document.querySelector('[aria-label="节点大小"]').click()`)
    await wait(50)
    const selected = await js(`(()=>{const option=[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.trim()===${JSON.stringify(text)});option?.click();return Boolean(option)})()`)
    if (!selected) throw new Error(`missing node size option: ${text}`)
    await wait(delay)
  }
  const canvasRect = () => js(`(()=>{const rect=document.querySelector('[data-test="force-graph-3d"] canvas').getBoundingClientRect();return {x:Math.floor(rect.x),y:Math.floor(rect.y),width:Math.ceil(rect.width),height:Math.ceil(rect.height)}})()`)
  const relativePoints = () => js(`(()=>['role:r1','branch:b1','entry:e1'].map(id=>{const label=document.querySelector('[data-graph-node-id="'+id+'"]');return {id,x:parseFloat(label.style.left),y:parseFloat(label.style.top)}}))()`)
  const absolutePoint = id => js(`(()=>{const label=document.querySelector('[data-graph-node-id="${id}"]'),host=label.parentElement.getBoundingClientRect();return {x:host.left+parseFloat(label.style.left),y:host.top+parseFloat(label.style.top)}})()`)
  const absolutePoints = () => js(`(()=>['role:r1','branch:b1','entry:e1'].map(id=>{const label=document.querySelector('[data-graph-node-id="'+id+'"]'),host=label.parentElement.getBoundingClientRect();return {id,x:host.left+parseFloat(label.style.left),y:host.top+parseFloat(label.style.top)}}))()`)
  const prefs = () => js(`JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'))`)

  await wait(350)
  await js(`document.querySelector('[data-nav="graph"]').click()`)
  if (!await until(`document.querySelector('[data-test="force-graph-3d"] canvas')&&document.querySelector('[data-test="force-graph-3d"] canvas').getContext('webgl2')`)) throw new Error('real WebGL2 graph unavailable')
  await until(`document.querySelector('[data-graph-node-id="branch:b1"]')`)
  await js(`document.querySelector('[data-graph-node-id="branch:b1"]').click()`)
  await wait(80)
  await js(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('临时展开'))?.click()`)
  await until(`document.querySelector('[data-graph-node-id="entry:e1"]')`)
  await until(`window.__graphRaf.size===0`, 15000)
  await js(`(()=>{const canvas=document.querySelector('[data-test="force-graph-3d"] canvas'),rect=canvas.getBoundingClientRect();canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:119,isPrimary:true,button:0,clientX:rect.left+3,clientY:rect.top+3}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:119,isPrimary:true,button:0,clientX:rect.left+3,clientY:rect.top+3}));document.querySelectorAll('.node-label').forEach(label=>label.style.visibility='hidden')})()`)
  await wait(200)

  const sizes = {}
  for (const [key, label] of [['compact', '紧凑'], ['normal', '标准'], ['large', '大']]) {
    await choose(label, 650)
    await js(`new Promise(resolve=>{document.querySelectorAll('.node-label').forEach(node=>node.style.visibility='hidden');requestAnimationFrame(()=>requestAnimationFrame(resolve))})`)
    const rect = await canvasRect()
    const points = await relativePoints()
    sizes[key] = nodeMetrics(await wc.capturePage(rect), points)
    if (screenshotDir) {
      await js(`new Promise(resolve=>{document.querySelectorAll('.node-label').forEach(node=>node.style.visibility='visible');document.querySelector('[data-action="open-settings"]').click();requestAnimationFrame(()=>requestAnimationFrame(resolve))})`)
      await wait(120)
      mkdirSync(screenshotDir, { recursive: true })
      writeFileSync(join(screenshotDir, `s19-3d-size-${key}.png`), (await wc.capturePage()).toPNG())
      await js(`document.querySelectorAll('.node-label').forEach(node=>node.style.visibility='hidden')`)
    }
  }

  const rect = await canvasRect()
  await mouse('mouseWheel', rect.x + rect.width / 2, rect.y + rect.height / 2, { deltaX: 0, deltaY: 1800 })
  await wait(220)
  const hitBySize = {}
  for (const [key, label] of [['compact', '紧凑'], ['normal', '标准'], ['large', '大']]) {
    await choose(label, 250)
    await js(`delete document.querySelector('[data-test="force-graph-3d"]').dataset.dragFixed`)
    const projected = await absolutePoints()
    const before = projected.find(point => point.id === 'branch:b1')
    const center = projected.reduce((sum, point) => ({ x: sum.x + point.x / projected.length, y: sum.y + point.y / projected.length }), { x: 0, y: 0 })
    const length = Math.hypot(before.x - center.x, before.y - center.y)
    const outward = { x: (before.x - center.x) / length, y: (before.y - center.y) / length }
    const start = { x: before.x + outward.x * 18, y: before.y + outward.y * 18 }
    const end = { x: start.x + outward.x * 30 - outward.y * 16, y: start.y + outward.y * 30 + outward.x * 16 }
    const cameraBefore = (await prefs()).camera3d
    await mouse('mouseMoved', start.x, start.y)
    await wait(50)
    const cursor18 = await js(`document.querySelector('[data-test="force-graph-3d"] canvas').style.cursor`)
    await drag(start, end)
    const after = await absolutePoint('branch:b1')
    const cameraAfter = (await prefs()).camera3d
    hitBySize[key] = {
      distance: cameraBefore.distance,
      cursor18,
      moved: Math.hypot(after.x - before.x, after.y - before.y),
      cameraStable: JSON.stringify(cameraAfter) === JSON.stringify(cameraBefore),
      dragFixed: await js(`document.querySelector('[data-test="force-graph-3d"]').dataset.dragFixed`)
    }
  }

  const labelStyles = await js(`(()=>['role:r1','branch:b1','entry:e1'].map(id=>{const el=document.querySelector('[data-graph-node-id="'+id+'"]');return el?el.style.left+'|'+el.style.top:''}))()`)
  const result = { sizes, labelStyles, hitBySize, errors: await js(`window.__errors`) }
  writeFileSync(resultFile, JSON.stringify(result))
  win.destroy()
  process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
