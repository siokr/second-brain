const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

/*
 * 使用反馈三件事的真 Electron 探针：
 *  2d —— 力导向 2D 拖动节点松手后，整张图不再被「重新热开」，其他节点位置必须一动不动。
 *  3d —— 深色画布上选中节点：标签仍是画布自己的深底浅字（不再借应用面板变成亮底），
 *         并且三种节点外观下选中都有同一个选中环。
 */
const mode = process.argv.find(arg => arg.startsWith('--mode='))?.slice('--mode='.length) || '2d'
const resultFile = process.argv.find(arg => arg.startsWith('--result-file='))?.slice('--result-file='.length)
const screenshotFile = process.argv.find(arg => arg.startsWith('--screenshot='))?.slice('--screenshot='.length)
/* 深色 / 均衡 的选中环色（graphVisuals PALETTES.dark.balanced.selectionRing） */
const RING_RGB = [143, 199, 255]
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.commandLine.appendSwitch('force-device-scale-factor', '1')

function countNear(image, target) {
  const { width, height } = image.getSize()
  const pixels = image.getBitmap()
  let count = 0
  for (let offset = 0; offset < width * height * 4; offset += 4) {
    const r = pixels[offset + 2], g = pixels[offset + 1], b = pixels[offset]
    if (Math.abs(r - target[0]) + Math.abs(g - target[1]) + Math.abs(b - target[2]) <= 45) count += 1
  }
  return count
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: mode === '2d',
    width: 1200,
    height: 760,
    webPreferences: {
      contextIsolation: false,
      backgroundThrottling: false,
      preload: join(__dirname, 's17-graph-ui-preload.cjs'),
      additionalArguments: [`--renderer=${mode}`]
    }
  })
  const wc = win.webContents
  await wc.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  wc.debugger.attach('1.3')
  const js = source => wc.executeJavaScript(source)
  const until = async (source, timeout = 10000) => {
    const end = Date.now() + timeout
    while (Date.now() < end) { if (await js(`Boolean(${source})`)) return true; await wait(40) }
    return false
  }
  const mouse = (type, x, y, extra = {}) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, ...extra })

  if (mode === '2d') {
    await wait(300)
    await js(`document.querySelector('[data-nav="graph"]').click()`)
    if (!await until(`document.querySelector('.force-graph[data-label-phase="dom"] [data-graph-node-id="branch:b1"]')`, 15000)) throw new Error('2D graph did not settle')
    const positions = () => js(`(()=>{const out={};for(const label of document.querySelectorAll('.node-label'))out[label.dataset.graphNodeId]=[parseFloat(label.style.left),parseFloat(label.style.top)];return out})()`)
    /* 等仿真彻底停下：data-label-phase 连续 3 次采样都是 dom（这期间没有 tick 再起过）。
     * 只比两次坐标不够：负载高时 DOM 标签位置可能没刷新，会把「还在跑」误判成已停。 */
    let steady = 0
    for (let index = 0; index < 80 && steady < 3; index += 1) {
      await wait(200)
      steady = await js(`document.querySelector('.force-graph')?.getAttribute('data-label-phase') === 'dom'`) ? steady + 1 : 0
    }
    const baseline = await positions()
    const center = () => js(`(()=>{const label=document.querySelector('[data-graph-node-id="branch:b1"]'),host=document.querySelector('.force-graph').getBoundingClientRect();return {x:host.left+parseFloat(label.style.left),y:host.top+parseFloat(label.style.top)}})()`)
    const afterDrags = []
    for (const [dx, dy] of [[34, 18], [-28, 24], [31, -22], [-25, -20]]) {
      const from = await center()
      await js(`document.querySelectorAll('.node-label').forEach(label=>label.style.pointerEvents='none')`)
      await mouse('mouseMoved', from.x, from.y)
      await mouse('mousePressed', from.x, from.y, { button: 'left', buttons: 1, clickCount: 1 })
      for (const progress of [.3, .65, 1]) {
        await mouse('mouseMoved', from.x + dx * progress, from.y + dy * progress, { button: 'left', buttons: 1 })
        await wait(35)
      }
      await mouse('mouseReleased', from.x + dx, from.y + dy, { button: 'left', buttons: 0, clickCount: 1 })
      await js(`document.querySelectorAll('.node-label').forEach(label=>label.style.pointerEvents='')`)
      await wait(900)
      await until(`document.querySelector('.force-graph[data-label-phase="dom"] [data-graph-node-id="branch:b1"]')`)
      afterDrags.push(await positions())
    }
    const settled = await js(`({selected:document.querySelector('[data-graph-node-id="branch:b1"]').classList.contains('selected'),fixed:document.querySelector('[data-graph-node-id="branch:b1"]').dataset.graphFixed})`)
    writeFileSync(resultFile, JSON.stringify({ mode, baseline, afterDrags, settled, errors: await js(`window.__errors`) }))
    win.destroy()
    process.exit(0)
  }

  /* ── 3D ──────────────────────────────────────────────────────────── */
  const choose = async (label, text, delay = 450) => {
    await js(`document.querySelector('[aria-label="${label}"]').click()`)
    await wait(50)
    const picked = await js(`(()=>{const option=[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.trim().includes(${JSON.stringify(text)}));option?.click();return Boolean(option)})()`)
    if (!picked) throw new Error(`missing option ${label}/${text}`)
    await wait(delay)
  }
  const canvasRect = () => js(`(()=>{const rect=document.querySelector('[data-test="force-graph-3d"] canvas').getBoundingClientRect();return {x:Math.floor(rect.x),y:Math.floor(rect.y),width:Math.ceil(rect.width),height:Math.ceil(rect.height)}})()`)
  const ringPixels = async () => {
    await js(`document.querySelectorAll('.node-label').forEach(label=>label.style.visibility='hidden')`)
    await wait(80)
    /* 隐藏窗口里 rAF 会被节流到 ~1Hz：等渲染真的落地再数。 */
    let count = 0
    for (let attempt = 0; attempt < 12 && count < 80; attempt += 1) {
      count = countNear(await wc.capturePage(await canvasRect()), RING_RGB)
      if (count < 80) await wait(500)
    }
    await js(`document.querySelectorAll('.node-label').forEach(label=>label.style.visibility='visible')`)
    return count
  }
  await wait(300)
  await js(`document.querySelector('[data-nav="graph"]').click()`)
  if (!await until(`document.querySelector('[data-test="force-graph-3d"] canvas')&&document.querySelector('[data-graph-node-id="branch:b1"]')`, 15000)) throw new Error('3D graph did not appear')
  await choose('画布底色', '深色', 600)
  await js(`document.querySelector('[data-graph-node-id="branch:b1"]').click()`)
  /* 不在这里抛：环没亮就照实记 flag=false，让验收脚本的断言去红。 */
  await until(`document.querySelector('[data-test="force-graph-3d"]').dataset.selectionRing==='true'`, 8000)
  const selectedLabel = await js(`(()=>{const element=document.querySelector('[data-test="force-graph-3d"] .node-label.selected');if(!element)return null;const style=getComputedStyle(element);return {color:style.color,background:style.backgroundColor,outlineColor:style.outlineColor,outlineWidth:style.outlineWidth}})()`)
  const rings = {}
  for (const [key, label] of [['constellation', '星座微光'], ['outline', '清晰轮廓'], ['shape', '类型形状']]) {
    await choose('节点外观', label, 600)
    await wait(1200)
    rings[key] = { flag: await js(`document.querySelector('[data-test="force-graph-3d"]').dataset.selectionRing`), pixels: await ringPixels() }
  }
  if (screenshotFile) {
    await choose('节点外观', '星座微光', 600)
    await wait(1200)
    writeFileSync(screenshotFile, (await wc.capturePage()).toJPEG(82))
  }
  /* 点空白取消选中：环应当消失 */
  await js(`(()=>{const canvas=document.querySelector('[data-test="force-graph-3d"] canvas'),r=canvas.getBoundingClientRect();canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:121,isPrimary:true,button:0,clientX:r.left+2,clientY:r.top+2}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:121,isPrimary:true,button:0,clientX:r.left+2,clientY:r.top+2}))})()`)
  await until(`document.querySelector('[data-test="force-graph-3d"]').dataset.selectionRing==='false'`, 8000)
  const deselected = { flag: await js(`document.querySelector('[data-test="force-graph-3d"]').dataset.selectionRing`), pixels: await ringPixels() }
  writeFileSync(resultFile, JSON.stringify({ mode, selectedLabel, rings, deselected, errors: await js(`window.__errors`) }))
  win.destroy()
  process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
