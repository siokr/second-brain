const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.commandLine.appendSwitch('force-device-scale-factor', '1')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs') } })
  const wc = win.webContents
  await wc.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  wc.debugger.attach('1.3')
  const js = source => wc.executeJavaScript(source)
  const until = async (source, timeout = 6000) => { const end = Date.now() + timeout; while (Date.now() < end) { const value = await js(`Boolean(${source})`); if (value) return true; await wait(40) } return false }
  const mouse = (type, x, y, extra = {}) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, ...extra })
  const drag = async (from, to, extra = {}) => { await mouse('mousePressed', from.x, from.y, { button: extra.button || 'left', buttons: extra.buttons || 1, clickCount: 1, modifiers: extra.modifiers || 0 }); await mouse('mouseMoved', to.x, to.y, { button: extra.button || 'left', buttons: extra.buttons || 1, modifiers: extra.modifiers || 0 }); await mouse('mouseReleased', to.x, to.y, { button: extra.button || 'left', buttons: 0, clickCount: 1, modifiers: extra.modifiers || 0 }); await wait(140) }
  const click = async (point, count = 1) => { await mouse('mousePressed', point.x, point.y, { button: 'left', buttons: 1, clickCount: count }); await mouse('mouseReleased', point.x, point.y, { button: 'left', buttons: 0, clickCount: count }); await wait(100) }
  const key = key => wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key })
  const canvasRect = () => js(`(()=>{const r=document.querySelector('[data-test="force-graph-3d"] canvas').getBoundingClientRect();return {x:r.left,y:r.top,width:r.width,height:r.height}})()`)
  const nodePoint = id => js(`(()=>{const e=document.querySelector('[data-graph-node-id="${id}"]');if(!e)return null;const h=e.parentElement.getBoundingClientRect();return {x:h.left+parseFloat(e.style.left),y:h.top+parseFloat(e.style.top)}})()`)
  const prefs = () => js(`JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'))||{camera3d:{yaw:0,pitch:0,distance:180,targetX:0,targetY:0,targetZ:0}}`)
  const button = text => js(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!b)return false;b.click();return true})()`)
  const choose = async (label, text) => { await js(`document.querySelector('[aria-label="${label}"]').click()`); await wait(40); const found = await js(`(()=>{const option=[...document.querySelectorAll('[role="option"]')].find(x=>x.textContent.includes(${JSON.stringify(text)}));option?.click();return Boolean(option)})()`); await wait(240); return found }
  const inspectorHas = text => js(`document.querySelector('[aria-label="关系详情"]')?.textContent.includes(${JSON.stringify(text)})||false`)
  const pc = s => js(`__calls.slice(${s}).filter(x=>x[0].includes('Position')).map(x=>x[0]).join()`)

  await wait(400); await js(`document.querySelector('[data-nav="graph"]').click()`)
  const real3d = Boolean(await until(`document.querySelector('[data-test="force-graph-3d"] canvas')&&document.querySelector('[data-test="force-graph-3d"] canvas').getContext('webgl2')`))
  await until(`document.querySelector('[data-graph-node-id="branch:b1"]')`)
  const settled = Boolean(await until(`window.__graphRaf.size===0`, 15000))
  const settleState = await js(`({graph:window.__graphRaf.size,all:window.__activeRaf.size,calls:window.__rafCalls})`)
  const rect = await canvasRect()
  await js(`new Promise(resolve=>{const style=document.createElement('style');style.id='s17-webgl-proof';style.textContent='[data-test="force-graph-3d"] .node-label,[data-test="force-graph-3d"] .canvas-a11y>:not(canvas){visibility:hidden!important}';document.head.append(style);requestAnimationFrame(()=>requestAnimationFrame(resolve))})`)
  const image = await wc.capturePage({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) })
  await js(`document.getElementById('s17-webgl-proof').remove()`)
  const bitmap = image.toBitmap(), clear = { b: 0x18, g: 0x13, r: 0x11 }; let webglPixels = 0
  for (let i = 0; i < bitmap.length; i += 4) if (Math.abs(bitmap[i] - clear.b) + Math.abs(bitmap[i + 1] - clear.g) + Math.abs(bitmap[i + 2] - clear.r) > 12) webglPixels++

  const camera0 = (await prefs()).camera3d
  await drag({ x: rect.x + 15, y: rect.y + 15 }, { x: rect.x + 85, y: rect.y + 50 })
  const cameraRotate = (await prefs()).camera3d
  const rotated = cameraRotate.yaw !== camera0.yaw || cameraRotate.pitch !== camera0.pitch
  await drag({ x: rect.x + 18, y: rect.y + 18 }, { x: rect.x + 78, y: rect.y + 52 }, { modifiers: 8 })
  const cameraPan = (await prefs()).camera3d
  const shifted = cameraPan.targetX !== cameraRotate.targetX || cameraPan.targetY !== cameraRotate.targetY || cameraPan.targetZ !== cameraRotate.targetZ
  await drag({ x: rect.x + 20, y: rect.y + 20 }, { x: rect.x + 55, y: rect.y + 42 }, { button: 'middle', buttons: 4 })
  const middlePan = (await prefs()).camera3d
  const middlePanned = middlePan.targetX !== cameraPan.targetX || middlePan.targetY !== cameraPan.targetY || middlePan.targetZ !== cameraPan.targetZ
  await mouse('mouseWheel', rect.x + 25, rect.y + 25, { deltaX: 0, deltaY: -220 })
  await wait(120); const cameraZoom = (await prefs()).camera3d
  const zoomed = cameraZoom.distance < middlePan.distance

  let point = await nodePoint('branch:b1'); await click(point)
  const selected = await inspectorHas('分支甲')
  const ariaSelected = await js(`(()=>{const list=document.querySelector('[data-test="force-graph-3d"] [role="listbox"]'),active=list?.getAttribute('aria-activedescendant'),selected=[...document.querySelectorAll('[id^="graph-3d-option-"][aria-selected="true"]')];return active==='graph-3d-option-branch:b1'&&selected.length===1&&selected[0].id===active})()`)
  await js(`document.querySelector('[data-graph-node-id="role:r1"]').click()`); await wait(80)
  const labelAria = await js(`document.querySelector('[data-test="force-graph-3d"] [role="listbox"]').getAttribute('aria-activedescendant')==='graph-3d-option-role:r1'&&document.querySelector('[aria-label="关系详情"]')?.textContent.includes('角色甲')`)
  await click({ x: rect.x + 4, y: rect.y + 4 }); await wait(80)
  const ariaCleared = await js(`!document.querySelector('[data-test="force-graph-3d"] [role="listbox"]').hasAttribute('aria-activedescendant')&&document.querySelectorAll('[id^="graph-3d-option-"][aria-selected="true"]').length===0`)
  point = await nodePoint('branch:b1'); await click(point); const ariaSynced = ariaSelected && labelAria && ariaCleared
  const dragCamera = (await prefs()).camera3d; const writes0 = await js(`window.__calls.filter(x=>x[0]==='graphSavePosition').length`)
  await drag(point, { x: point.x + 45, y: point.y + 30 }); const point2 = await nodePoint('branch:b1')
  const dragCamera2 = (await prefs()).camera3d; const writes1 = await js(`window.__calls.filter(x=>x[0]==='graphSavePosition').length`)
  const nodeDragged = Math.hypot(point2.x - point.x, point2.y - point.y) > 12
  const dragNoRotate = JSON.stringify(dragCamera2) === JSON.stringify(dragCamera)
  const dragNoAutoPin = writes1 === writes0 && await js(`window.__positions.size===0`)

  await click(point2, 2)
  const doubleOpened = Boolean(await until(`document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page'`))
  await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"]')`); await until(`window.__graphRaf.size===0`, 7000)
  const cameraBeforeRemount = (await prefs()).camera3d
  await wc.reload(); await until(`document.querySelector('[data-nav="graph"]')`); await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"]')`); await wait(300)
  const cameraReload = (await prefs()).camera3d
  const cameraStored = JSON.stringify(cameraReload) === JSON.stringify(cameraBeforeRemount)
  await js(`localStorage.setItem('second-brain:graph-ui:v1',JSON.stringify({...JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')),camera3d:{yaw:1,pitch:99,distance:9999,targetX:2,targetY:3,targetZ:4}}))`)
  await wc.reload(); await until(`document.querySelector('[data-nav="graph"]')`); await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"]')`); let cameraRect = await canvasRect(); await mouse('mouseWheel', cameraRect.x + 5, cameraRect.y + 5, { deltaX: 0, deltaY: 1 }); await wait(100); const boundedCamera = (await prefs()).camera3d
  await js(`localStorage.setItem('second-brain:graph-ui:v1',JSON.stringify({...JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')),camera3d:{yaw:1,pitch:0,distance:180,targetX:2,targetY:'bad',targetZ:4}}))`)
  await wc.reload(); await until(`document.querySelector('[data-nav="graph"]')`); await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"]')`); cameraRect = await canvasRect(); await mouse('mouseWheel', cameraRect.x + 5, cameraRect.y + 5, { deltaX: 0, deltaY: 1 }); await wait(100); const resetCamera = (await prefs()).camera3d
  const cameraValidated = boundedCamera.pitch === 1.45 && boundedCamera.distance === 900 && boundedCamera.targetY === 3 && resetCamera.yaw === 0 && resetCamera.pitch === 0 && resetCamera.distance >= 180 && resetCamera.distance < 181 && resetCamera.targetX === 0 && resetCamera.targetY === 0 && resetCamera.targetZ === 0
  await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"]')`); await wait(250)

  point = await nodePoint('branch:b1'); await click(point); await drag(point, { x: point.x + 38, y: point.y + 25 }); await button('固定位置'); await until(`window.__positions.size===1`)
  const pinOnce = await js(`window.__calls.filter(x=>x[0]==='graphSavePosition'&&x[1].fixed).length===1&&window.__positions.size===1`)
  await button('刷新'); await wait(250); const pinReload = await js(`window.__positions.size===1&&document.querySelector('[aria-label="关系详情"]')?.textContent.includes('取消固定位置')`)
  await button('重新布局'); await wait(350); const relayoutPreserved = await js(`window.__positions.size===1&&document.querySelector('[aria-label="关系详情"]')?.textContent.includes('取消固定位置')`)
  await button('取消固定位置'); await until(`window.__positions.size===0`); const unpinned = await js(`window.__calls.some(x=>x[0]==='graphSavePosition'&&!x[1].fixed)`)

  point = await nodePoint('branch:b1'); await drag(point, { x: point.x + 32, y: point.y + 20 }); await js(`document.querySelector('[data-graph-node-id="branch:b1"]').click()`); await wait(80); await button('固定位置'); await until(`window.__positions.size===1`)
  await js(`(()=>{window.confirm=()=>false;return true})()`); await button('清除固定位置'); await wait(100); const clearCancelled = await js(`window.__positions.size===1`)
  await js(`(()=>{window.confirm=()=>true;return true})()`); await button('清除固定位置'); await until(`window.__positions.size===0`); const clearAccepted = await js(`window.__calls.some(x=>x[0]==='graphClearPositions')`)

  let queueStart = await js(`window.__calls.length`); point = await nodePoint('branch:b1'); await drag(point, { x: point.x + 26, y: point.y + 16 }); await js(`document.querySelector('[data-graph-node-id="branch:b1"]').click()`); await js(`window.__deferPosition('save')`); await button('固定位置'); await until(`window.__calls.slice(${queueStart}).some(x=>x[0]==='graphSavePosition')`); await button('清除固定位置'); await wait(120)
  const stcBlocked = await pc(queueStart) === 'graphSavePosition'
  await js(`window.__releasePosition('save')`); await until(`window.__calls.slice(${queueStart}).some(x=>x[0]==='graphClearPositions')`); await wait(120)
  const saveThenClear = stcBlocked && await pc(queueStart) === 'graphSavePosition,graphClearPositions' && await js(`window.__positions.size===0`)
  queueStart = await js(`window.__calls.length`); await js(`window.__positions.set('role:r1'+String.fromCharCode(0)+'old',{x:1,y:2,z:3});window.__deferPosition('clear')`); await button('清除固定位置'); await until(`window.__calls.slice(${queueStart}).some(x=>x[0]==='graphClearPositions')`); point = await nodePoint('branch:b1'); await drag(point, { x: point.x + 24, y: point.y + 14 }); await js(`document.querySelector('[data-graph-node-id="branch:b1"]').click()`); await button('固定位置'); await wait(120)
  const ctsBlocked = await pc(queueStart) === 'graphClearPositions'
  await js(`window.__releasePosition('clear')`); await until(`window.__calls.slice(${queueStart}).some(x=>x[0]==='graphSavePosition')`); await wait(120)
  const clearThenSave = ctsBlocked && await pc(queueStart) === 'graphClearPositions,graphSavePosition' && await js(`[...window.__positions.keys()].some(x=>x.endsWith(String.fromCharCode(0)+'branch:b1'))`)
  queueStart = await js(`window.__calls.length`); await js(`window.__deferPosition('save')`); await button('取消固定位置'); await until(`window.__calls.slice(${queueStart}).some(x=>x[0]==='graphSavePosition')`); await button('清除固定位置'); await wait(120)
  const rejectBlocked = await pc(queueStart) === 'graphSavePosition'
  await js(`window.__releasePosition('save',{throw:true})`); await until(`window.__calls.slice(${queueStart}).some(x=>x[0]==='graphClearPositions')`); await wait(120)
  const rejectContinued = rejectBlocked && await pc(queueStart) === 'graphSavePosition,graphClearPositions' && await js(`window.__positions.size===0`)
  const positionQueueOrdered = saveThenClear && clearThenSave && rejectContinued

  point = await nodePoint('branch:b1'); await click(point); await drag(point, { x: point.x + 28, y: point.y + 18 }); await js(`window.__deferPosition('save')`); await button('固定位置'); await choose('图范围', '全部角色'); await js(`window.__releasePosition('save')`); await wait(180)
  await js(`document.querySelector('[data-graph-node-id="branch:b1"]')?.click()`); await wait(80)
  const saveScopeSafe = await js(`!document.querySelector('[aria-label="关系详情"]')?.textContent.includes('取消固定位置')&&!document.body.textContent.includes('位置未保存')`)
  await js(`window.__positions.set('all'+String.fromCharCode(0)+'branch:b1',{x:12,y:18,z:3});window.__positions.set('role:r1'+String.fromCharCode(0)+'branch:b1',{x:10,y:16,z:2})`); await choose('图范围', '当前角色'); await button('刷新'); await wait(220); await js(`window.__deferPosition('clear')`); await js(`(()=>{window.confirm=()=>true;return true})()`); await button('清除固定位置'); await choose('图范围', '全部角色'); await js(`window.__releasePosition('clear')`); await wait(180)
  await js(`document.querySelector('[data-graph-node-id="branch:b1"]')?.click()`); await wait(80)
  const clearScopeSafe = await js(`document.querySelector('[aria-label="关系详情"]')?.textContent.includes('取消固定位置')&&!document.body.textContent.includes('清除固定位置失败')`)
  await choose('图范围', '当前角色'); point = await nodePoint('branch:b1'); await click(point); await button('取消固定位置'); await wait(120); point = await nodePoint('branch:b1'); await drag(point, { x: point.x + 25, y: point.y + 15 }); await js(`window.__deferPosition('save')`); await button('固定位置'); await js(`document.querySelector('[data-nav="memory"]').click()`); await wait(100); await js(`window.__releasePosition('save',{ok:false,changed:0})`); await wait(160)
  const positionUnmountSafe = await js(`window.__errors.length===0&&!document.body.textContent.includes('位置未保存')`)
  const positionScopeRace = saveScopeSafe && clearScopeSafe

  await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"]')`)
  await js(`(()=>{window.__pinned.add('b1');return true})()`)
  await button('刷新'); await until(`document.querySelector('[data-graph-node-id="entry:e1"]')`); await until(`window.__graphRaf.size===0`, 7000)
  const a = await nodePoint('branch:b1'), b = await nodePoint('entry:e1')
  let edgeReadable = false
  for (const t of [.3, .5, .7]) { await click({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); if (await inspectorHas('可读备注')) { edgeReadable = true; break } }

  await js(`window.__largeCount=1000`); await button('刷新'); await until(`document.getElementById('graph-3d-option-entry:large-998')`, 7000)
  await js(`document.querySelector('[data-test="force-graph-3d"] [role="listbox"]').focus()`); await key('End'); await wait(100)
  const largeKeyboard = await inspectorHas('大图节点998') && await js(`document.querySelector('[role="listbox"]').getAttribute('aria-activedescendant')==='graph-3d-option-entry:large-998'`)
  await key('Home'); await key('Enter'); const largeEnter = Boolean(await until(`document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page'`))
  await js(`window.__largeCount=0`)

  for (let i = 0; i < 3; i++) { await js(`document.querySelector('[data-nav="graph"]').click()`); await wait(180); await js(`document.querySelector('[data-nav="memory"]').click()`); await wait(180) }
  await wait(1000)
  const cleanup = await js(`({raf:window.__activeRaf.size,graphRaf:window.__graphRaf.size,observers:window.__observers,listeners:window.__pointerListeners,contexts:window.__contexts,errors:window.__errors})`)

  await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"] canvas')`); await until(`document.querySelector('[data-graph-node-id="branch:b1"]')`)
  point = await nodePoint('branch:b1'); await click(point); await drag(point, { x: point.x + 34, y: point.y + 22 }); await button('固定位置'); await until(`window.__positions.size>0`)
  const fallbackWrites = await js(`window.__calls.filter(x=>x[0]==='graphSavePosition').length`)
  const fallbackInteractive = await js(`(()=>{const c=document.querySelector('[data-test="force-graph-3d"] canvas'),gl=c.getContext('webgl2')||c.getContext('webgl');gl.getExtension('WEBGL_lose_context').loseContext();return true})()`)
  const fallbackSwitched = Boolean(await until(`document.body.textContent.includes('WebGL 上下文已丢失，已降级到 2D')&&document.querySelector('[data-test="force-graph-3d"]')===null`))
  await until(`document.querySelector('[data-graph-node-id="branch:b1"]')`)
  const fallbackPoint = await nodePoint('branch:b1'), fallbackCount = await js(`document.querySelectorAll('[data-graph-node-id]').length`); let fallbackMoved = fallbackPoint; if (fallbackPoint) { await click(fallbackPoint); await drag(fallbackPoint, { x: fallbackPoint.x + 42, y: fallbackPoint.y + 26 }); fallbackMoved = await nodePoint('branch:b1') }
  const fallbackSelected = await inspectorHas('分支甲')
  const twoDFallbackIsolated = fallbackCount === 3 && fallbackPoint && fallbackMoved && Math.hypot(fallbackMoved.x - fallbackPoint.x, fallbackMoved.y - fallbackPoint.y) > 12 && await js(`window.__calls.filter(x=>x[0]==='graphSavePosition').length===${fallbackWrites}`)

  const result = { real3d, webglPixels, settled, settleState, rotated, shifted, middlePanned, zoomed, selected, ariaSynced, nodeDragged, dragNoRotate, dragNoAutoPin, doubleOpened, cameraStored, cameraValidated, pinOnce, pinReload, relayoutPreserved, unpinned, clearCancelled, clearAccepted, positionQueueOrdered, positionScopeRace, positionUnmountSafe, edgeReadable, largeKeyboard, largeEnter, fallbackInteractive: fallbackInteractive && fallbackSwitched && fallbackSelected, twoDFallbackIsolated, cleanup }
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file=')); if (resultArg) writeFileSync(resultArg.slice(14), JSON.stringify(result))
  wc.debugger.detach(); win.destroy(); app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
