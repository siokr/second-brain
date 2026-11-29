const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const createDragHelpers = require('./s18-graph-drag-helpers.cjs')

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.commandLine.appendSwitch('force-device-scale-factor', '1')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs') } })
  const wc = win.webContents
  await wc.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  wc.debugger.attach('1.3')
  const js = source => wc.executeJavaScript(source)
  const until = async (source, timeout = 6000) => { const end = Date.now() + timeout; while (Date.now() < end) { const value = await js(`Boolean(${source})`); if (value) return true; await wait(40) } return false }
  const { mouse, drag, click, canvasRect, nodePoint, labelPoint, prefs, button, choose } = createDragHelpers({ wc, js, wait })
  const key = key => wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key })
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
  const dragSessionVisible = await inspectorHas('会话位置')
  const dragSessionFixed = await js(`document.querySelector('[data-test="force-graph-3d"]')?.dataset.dragFixed==='true'`)
  await button('刷新'); await wait(220); const pointAfterRefresh = await nodePoint('branch:b1')
  const dragSessionStable = Math.hypot(pointAfterRefresh.x - point2.x, pointAfterRefresh.y - point2.y) < 3 && await inspectorHas('会话位置')
  await choose('节点大小', '紧凑'); const farRect = await canvasRect(); await mouse('mouseWheel', farRect.x + farRect.width / 2, farRect.y + farRect.height / 2, { deltaX: 0, deltaY: 1800 }); await wait(160)
  const farPoint = await nodePoint('branch:b1'), farCamera = (await prefs()).camera3d
  await drag({ x: farPoint.x + 18, y: farPoint.y }, { x: farPoint.x + 48, y: farPoint.y + 22 }); const farMoved = await nodePoint('branch:b1')
  const compactFarDrag = farCamera.distance > 500 && Math.hypot(farMoved.x - farPoint.x, farMoved.y - farPoint.y) > 8 && JSON.stringify((await prefs()).camera3d) === JSON.stringify(farCamera)

  await mouse('mouseWheel', farRect.x + farRect.width / 2, farRect.y + farRect.height / 2, { deltaX: 0, deltaY: -1800 }); await until(`document.querySelector('[data-graph-node-id="branch:b1"]')`); await wait(180)
  const labelBefore = await nodePoint('branch:b1'), labelHit = await labelPoint('branch:b1'), labelCamera = (await prefs()).camera3d
  await js(`document.documentElement.dataset.graphLabelSelectCount='0';document.documentElement.dataset.graphLabelOpenCount='0'`)
  await click(labelHit); const labelSingleSelectCount = await js(`Number(document.documentElement.dataset.graphLabelSelectCount||0)`), labelPointerSelected = labelHit.path !== 'none' && await inspectorHas('分支甲')
  await js(`document.documentElement.dataset.graphLabelSelectCount='0'`); await drag(labelHit, { x: labelHit.x + 36, y: labelHit.y + 24 }); const labelAfter = await nodePoint('branch:b1'), labelDragSelectCount = await js(`Number(document.documentElement.dataset.graphLabelSelectCount||0)`)
  const labelPointerDragged = Math.hypot(labelAfter.x - labelBefore.x, labelAfter.y - labelBefore.y) > 8 && JSON.stringify((await prefs()).camera3d) === JSON.stringify(labelCamera)
  const cancelStart = await nodePoint('role:r1'), cancelLabel = await labelPoint('role:r1'), cancelCamera = (await prefs()).camera3d, cancelWrites = await js(`window.__calls.filter(x=>x[0]==='graphSavePosition').length`)
  await mouse('mousePressed', cancelLabel.x, cancelLabel.y, { button: 'left', buttons: 1, clickCount: 1 }); await mouse('mouseMoved', cancelLabel.x + 50, cancelLabel.y + 30, { button: 'left', buttons: 1 }); await js(`window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,clientX:${cancelLabel.x + 50},clientY:${cancelLabel.y + 30}}))`); await mouse('mouseReleased', cancelLabel.x + 50, cancelLabel.y + 30, { button: 'left', buttons: 0, clickCount: 1 }); await wait(180)
  const cancelAfter = await nodePoint('role:r1'), cancelHandled = await js(`document.querySelector('[data-test="force-graph-3d"]')?.dataset.pointerCancelled==='true'`), cancelDelta = Math.hypot(cancelAfter.x - cancelStart.x, cancelAfter.y - cancelStart.y), cancelCameraSame = JSON.stringify((await prefs()).camera3d) === JSON.stringify(cancelCamera), cancelWritesSame = await js(`window.__calls.filter(x=>x[0]==='graphSavePosition').length===${cancelWrites}`), cancelRolledBack = cancelHandled && cancelDelta < 3 && cancelCameraSame && cancelWritesSame
  const rotateCancelCamera = (await prefs()).camera3d; await mouse('mousePressed', farRect.x + 4, farRect.y + 4, {button:'left',buttons:1,clickCount:1}); await mouse('mouseMoved', farRect.x + 70, farRect.y + 40, {button:'left',buttons:1}); await js(`window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,clientX:${farRect.x + 70},clientY:${farRect.y + 40}}))`); await mouse('mouseReleased', farRect.x + 70, farRect.y + 40, {button:'left',buttons:0,clickCount:1}); await wait(100); const cameraCancelRolledBack = JSON.stringify((await prefs()).camera3d) === JSON.stringify(rotateCancelCamera)

  await js(`document.documentElement.dataset.graphLabelSelectCount='0';document.documentElement.dataset.graphLabelOpenCount='0'`); const openedLabel = await labelPoint('branch:b1'); await click(openedLabel, 2); const labelDoubleSelectCount = await js(`Number(document.documentElement.dataset.graphLabelSelectCount||0)`), labelDoubleOpenCount = await js(`Number(document.documentElement.dataset.graphLabelOpenCount||0)`)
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
  const relayoutClearedSession = !(await inspectorHas('会话位置'))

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

  const result = { real3d, webglPixels, settled, settleState, rotated, shifted, middlePanned, zoomed, selected, ariaSynced, nodeDragged, dragNoRotate, dragNoAutoPin, dragSessionVisible, dragSessionFixed, dragSessionStable, compactFarDrag, labelPointerSelected, labelPointerDragged, labelSingleSelectCount, labelDragSelectCount, labelDoubleSelectCount, labelDoubleOpenCount, cancelRolledBack, cameraCancelRolledBack, cancelHandled, cancelDelta, cancelCameraSame, cancelWritesSame, doubleOpened, cameraStored, cameraValidated, pinOnce, pinReload, relayoutPreserved, relayoutClearedSession, unpinned, clearCancelled, clearAccepted, positionQueueOrdered, positionScopeRace, positionUnmountSafe, edgeReadable, largeKeyboard, largeEnter, fallbackInteractive: fallbackInteractive && fallbackSwitched && fallbackSelected, twoDFallbackIsolated, cleanup }
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file=')); if (resultArg) writeFileSync(resultArg.slice(14), JSON.stringify(result))
  wc.debugger.detach(); win.destroy(); app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
