const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

app.commandLine.appendSwitch('force-device-scale-factor', '2')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 760,
    webPreferences: {
      contextIsolation: false,
      preload: join(__dirname, 's17-graph-ui-preload.cjs'),
      additionalArguments: ['--renderer=2d']
    }
  })
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  const result = await win.webContents.executeJavaScript(`(async()=>{
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
    const until=async(fn,timeout=5000)=>{const end=performance.now()+timeout;while(performance.now()<end){const value=fn();if(value)return value;await wait(16)}return null}
    document.querySelector('[data-nav="graph"]').click()
    const host=await until(()=>document.querySelector('.force-graph'))
    const initialCanvas=host.querySelector('canvas'),initialRect=initialCanvas.getBoundingClientRect()
    initialCanvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:initialRect.left+20,clientY:initialRect.top+20,deltaY:0}))
    await until(()=>host.getAttribute('data-label-phase')==='dom'&&host.querySelector('[data-graph-node-id="branch:b1"]'))
    const canvas=host?.querySelector('canvas'),ctx=canvas?.getContext('2d')
    const domLabels=(root=host)=>[...root.querySelectorAll('.node-label')].filter(label=>label.offsetParent!==null)
    const initialPhase=host.getAttribute('data-label-phase'),initialLabels=domLabels().length
    let graph=document.querySelector('.force-graph'),surface=graph.querySelector('canvas'),context=surface.getContext('2d'),rect=surface.getBoundingClientRect()
    const snapshot=()=>new Uint8ClampedArray(context.getImageData(0,0,surface.width,surface.height).data)
    const dispatchWheel=()=>{const wheelEvent=new Event('wheel',{bubbles:true,cancelable:true});Object.defineProperties(wheelEvent,{clientX:{value:rect.left+60},clientY:{value:rect.top+60},deltaY:{value:-120}});surface.dispatchEvent(wheelEvent)}
    const wheelTarget=document.elementFromPoint(rect.left+60,rect.top+60);graph=wheelTarget.closest('.force-graph');surface=wheelTarget;context=surface.getContext('2d');rect=surface.getBoundingClientRect();dispatchWheel();await wait(100);dispatchWheel();await wait(100)
    const movingPhase=graph.getAttribute('data-label-phase'),movingDom=domLabels(graph).length,timerPhase=movingPhase,movingPixels=snapshot()
    const domReturned=Boolean(await until(()=>graph.getAttribute('data-label-phase')==='dom'))
    const stablePixels=snapshot();let clearedPixels=0;for(let i=0;i<movingPixels.length;i+=4)if(movingPixels[i]!==stablePixels[i]||movingPixels[i+1]!==stablePixels[i+1]||movingPixels[i+2]!==stablePixels[i+2])clearedPixels++
    const stableDom=domLabels(graph).length,stableBranch=graph.querySelector('[data-graph-node-id="branch:b1"]');let clearedLabelInk=0
    if(stableBranch){const dpr=surface.width/rect.width,cx=parseFloat(stableBranch.style.left)*dpr,baseline=(parseFloat(stableBranch.style.top)-12)*dpr,minX=Math.max(0,Math.floor(cx-45*dpr)),maxX=Math.min(surface.width-1,Math.ceil(cx+45*dpr)),minY=Math.max(0,Math.floor(baseline-12*dpr)),maxY=Math.min(surface.height-1,Math.ceil(baseline+4*dpr)),background=stablePixels.slice(0,3);for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++){const i=(y*surface.width+x)*4,stableBackground=stablePixels[i]===background[0]&&stablePixels[i+1]===background[1]&&stablePixels[i+2]===background[2],movingInk=movingPixels[i]!==background[0]||movingPixels[i+1]!==background[1]||movingPixels[i+2]!==background[2];if(stableBackground&&movingInk)clearedLabelInk++}}
    graph=document.querySelector('.force-graph');surface=graph.querySelector('canvas');rect=surface.getBoundingClientRect();const pointer=(type,x,y,buttons)=>{const event=new Event(type,{bubbles:true,cancelable:true});Object.defineProperties(event,{pointerId:{value:91},buttons:{value:buttons},clientX:{value:x},clientY:{value:y}});surface.dispatchEvent(event)}
    const panStart={x:rect.left+8,y:rect.top+8};pointer('pointerdown',panStart.x,panStart.y,1);pointer('pointermove',panStart.x+30,panStart.y+20,1);await wait(0)
    const panPhase=graph.getAttribute('data-label-phase'),panDom=domLabels(graph).length
    pointer('pointerup',panStart.x+30,panStart.y+20,0);await until(()=>graph.getAttribute('data-label-phase')==='dom')
    const branch=graph.querySelector('[data-graph-node-id="branch:b1"]');branch?.click();await wait(20)
    const clicked=document.querySelector('[aria-label="关系详情"]')?.textContent.includes('分支甲')??false
    const listbox=graph.querySelector('[role="listbox"]');listbox?.focus();listbox?.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'End'}));await wait(20)
    const keyboardA11y=Boolean(listbox?.getAttribute('aria-activedescendant')&&document.getElementById(listbox.getAttribute('aria-activedescendant')))
    const stableLabel=graph.querySelector('[data-graph-node-id="branch:b1"]');stableLabel?.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,detail:2}));await wait(80)
    const doubleOpened=document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page'
    return {initialPhase,initialLabels,clicked,keyboardA11y,wheelTarget:wheelTarget?.tagName,movingPhase,movingDom,timerPhase,domReturned,stableDom,clearedPixels,clearedLabelInk,panPhase,panDom,doubleOpened,errors:window.__errors}
  })()`)
  const keyboardWin = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: ['--renderer=2d'] } })
  await keyboardWin.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  await keyboardWin.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms));document.querySelector('[data-nav="graph"]').click();for(let i=0;i<300&&!document.querySelector('.force-graph canvas');i++)await wait(20);const canvas=document.querySelector('.force-graph canvas'),rect=canvas.getBoundingClientRect(),event=new Event('wheel',{bubbles:true,cancelable:true});Object.defineProperties(event,{clientX:{value:rect.left+20},clientY:{value:rect.top+20},deltaY:{value:0}});canvas.dispatchEvent(event);for(let i=0;i<100&&!document.querySelector('[data-graph-node-id="branch:b1"]');i++)await wait(20);document.querySelector('[data-graph-node-id="branch:b1"]')?.focus();return document.activeElement?.getAttribute('data-graph-node-id')})()`)
  keyboardWin.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'ENTER' })
  keyboardWin.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'ENTER' })
  await new Promise(resolve => setTimeout(resolve, 100))
  result.keyboardOpened = await keyboardWin.webContents.executeJavaScript(`document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page'`)
  keyboardWin.destroy()
  const lifecycleWin = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: ['--renderer=2d', '--track-label-idle-timers'] } })
  await lifecycleWin.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  lifecycleWin.webContents.debugger.attach('1.3')
  const lifecycleSetup = await lifecycleWin.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),until=async(fn,timeout=6000)=>{const end=performance.now()+timeout;while(performance.now()<end){const value=fn();if(value)return value;await wait(10)}return null};document.querySelector('[data-nav="graph"]').click();let graph=await until(()=>document.querySelector('.force-graph')),canvas=graph.querySelector('canvas'),rect=canvas.getBoundingClientRect();canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:rect.left+20,clientY:rect.top+20,deltaY:0}));const initialLabel=await until(()=>graph.getAttribute('data-label-phase')==='dom'&&graph.querySelector('[data-graph-node-id="branch:b1"]'));initialLabel.click();const expand=await until(()=>[...document.querySelectorAll('[aria-label="关系详情"] button')].find(button=>button.textContent.includes('临时展开'))),frames=window.__graphFrameDurations.length;expand.click();await until(()=>{graph=document.querySelector('.force-graph');return graph?.getAttribute('data-label-phase')==='canvas'&&window.__graphFrameDurations.length>frames});const simulation={phase:graph.getAttribute('data-label-phase'),dom:graph.querySelectorAll('.node-label').length,frameDelta:window.__graphFrameDurations.length-frames};const label=await until(()=>{graph=document.querySelector('.force-graph');return graph?.getAttribute('data-label-phase')==='dom'&&graph.querySelector('[data-graph-node-id="branch:b1"]')});if(!label)return {__error:'label timeout',phase:graph?.getAttribute('data-label-phase'),dom:graph?.querySelectorAll('.node-label').length,frames:window.__graphFrameDurations.length-frames,nodes:graph?.querySelectorAll('[role="option"]').length};canvas=graph.querySelector('canvas');const host=label.parentElement.getBoundingClientRect(),point={x:host.left+parseFloat(label.style.left),y:host.top+parseFloat(label.style.top)},ctx=canvas.getContext('2d'),pixels=()=>{const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let sum=0;for(let i=0;i<data.length;i+=4)sum=(sum+(i+1)*data[i]+(i+3)*data[i+1]+(i+7)*data[i+2])>>>0;return sum};return {simulation,point,beforePixels:pixels()}})().catch(error=>({__error:String(error),stack:error?.stack}))`)
  if (lifecycleSetup.__error) throw new Error(`lifecycle setup failed: ${JSON.stringify(lifecycleSetup)}`)
  await lifecycleWin.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: lifecycleSetup.point.x, y: lifecycleSetup.point.y, button: 'left', buttons: 1, clickCount: 1 })
  await lifecycleWin.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: lifecycleSetup.point.x + 52, y: lifecycleSetup.point.y + 34, button: 'left', buttons: 1 })
  await new Promise(resolve => setTimeout(resolve, 30))
  const dragDuring = await lifecycleWin.webContents.executeJavaScript(`(()=>{const graph=document.querySelector('.force-graph'),canvas=graph.querySelector('canvas'),ctx=canvas.getContext('2d'),data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let pixels=0;for(let i=0;i<data.length;i+=4)pixels=(pixels+(i+1)*data[i]+(i+3)*data[i+1]+(i+7)*data[i+2])>>>0;return {phase:graph.getAttribute('data-label-phase'),dom:graph.querySelectorAll('.node-label').length,pixels}})()`)
  await lifecycleWin.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: lifecycleSetup.point.x + 52, y: lifecycleSetup.point.y + 34, button: 'left', buttons: 0, clickCount: 1 })
  const dragAfter = await lifecycleWin.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),end=performance.now()+6000,graph=document.querySelector('.force-graph');let label=null;while(performance.now()<end&&!label){if(graph.getAttribute('data-label-phase')==='dom')label=graph.querySelector('[data-graph-node-id="branch:b1"]');if(!label)await wait(10)}const host=label?.parentElement.getBoundingClientRect();return {phase:graph.getAttribute('data-label-phase'),dom:graph.querySelectorAll('.node-label').length,point:label&&host?{x:host.left+parseFloat(label.style.left),y:host.top+parseFloat(label.style.top)}:null}})()`)
  const labelWheelStart = await lifecycleWin.webContents.executeJavaScript(`(()=>{const graph=document.querySelector('.force-graph'),label=graph.querySelector('[data-graph-node-id="branch:b1"]'),rect=label.getBoundingClientRect();return {x:rect.left+rect.width/2,y:rect.top+rect.height/2,k:JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).camera.k}})()`)
  await lifecycleWin.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', x: labelWheelStart.x, y: labelWheelStart.y, deltaX: 0, deltaY: -180 })
  const labelWheelDuring = await lifecycleWin.webContents.executeJavaScript(`(()=>{const graph=document.querySelector('.force-graph');return {phase:graph.getAttribute('data-label-phase'),dom:graph.querySelectorAll('.node-label').length,k:JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).camera.k}})()`)
  await new Promise(resolve => setTimeout(resolve, 240))
  const labelWheelAfter = await lifecycleWin.webContents.executeJavaScript(`(()=>{const graph=document.querySelector('.force-graph');return {phase:graph.getAttribute('data-label-phase'),dom:graph.querySelectorAll('.node-label').length}})()`)
  const projection = await lifecycleWin.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),graph=document.querySelector('.force-graph'),label=graph.querySelector('[data-graph-node-id="branch:b1"]'),seen=new Set(),find=vnode=>{if(!vnode||seen.has(vnode))return null;seen.add(vnode);if(vnode.component){const component=vnode.component;if(component.type?.__name==='ForceGraph2D')return component;const nested=find(component.subTree);if(nested)return nested}if(Array.isArray(vnode.children))for(const child of vnode.children){const nested=find(child);if(nested)return nested}return null},component=find(document.querySelector('#app').__vue_app__._container._vnode),camera={...component.props.camera},beforeStyle={x:parseFloat(label.style.left),y:parseFloat(label.style.top)},beforeRect=label.getBoundingClientRect(),world={x:(beforeStyle.x-camera.x)/camera.k,y:(beforeStyle.y-camera.y)/camera.k},next={x:camera.x+37,y:camera.y+29,k:camera.k*1.1};Object.defineProperty(window,'devicePixelRatio',{value:1.75,configurable:true});window.dispatchEvent(new Event('resize'));component.props.camera=next;await wait(220);const current=graph.querySelector('[data-graph-node-id="branch:b1"]'),rect=current.getBoundingClientRect(),canvas=graph.querySelector('canvas');return {expected:{x:next.x+world.x*next.k,y:next.y+world.y*next.k},actual:{x:parseFloat(current.style.left),y:parseFloat(current.style.top)},rectDelta:{x:rect.left-beforeRect.left,y:rect.top-beforeRect.top},styleDelta:{x:parseFloat(current.style.left)-beforeStyle.x,y:parseFloat(current.style.top)-beforeStyle.y},dpr:canvas.width/canvas.getBoundingClientRect().width}})()`)
  const timerIsolation = await lifecycleWin.webContents.executeJavaScript(`(async()=>{const before=window.__labelIdleTimers?.size??-1;let during=-1;await new Promise(resolve=>{setTimeout(resolve,180);during=window.__labelIdleTimers?.size??-1});return {before,during,after:window.__labelIdleTimers?.size??-1}})()`)
  const cleanupBefore = await lifecycleWin.webContents.executeJavaScript(`(()=>{const graph=document.querySelector('.force-graph'),canvas=graph.querySelector('canvas'),rect=canvas.getBoundingClientRect();canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:rect.left+30,clientY:rect.top+30,deltaY:0}));const callbacks=window.__labelIdleTimerCallbacks;document.querySelector('[data-nav="memory"]').click();return {pending:window.__labelIdleTimers?.size??-1,callbacks}})()`)
  await new Promise(resolve => setTimeout(resolve, 260))
  const cleanupAfter = await lifecycleWin.webContents.executeJavaScript(`({active:window.__labelIdleTimers?.size??-1,callbacks:window.__labelIdleTimerCallbacks,graph:Boolean(document.querySelector('.force-graph')),labels:document.querySelectorAll('.force-graph .node-label').length,errors:window.__errors})`)
  Object.assign(result, { simulation: lifecycleSetup.simulation, dragDuring, dragAfter, dragStart: lifecycleSetup.point, dragBeforePixels: lifecycleSetup.beforePixels, labelWheelStart, labelWheelDuring, labelWheelAfter, projection, timerIsolation, cleanupBefore, cleanupAfter })
  lifecycleWin.webContents.debugger.detach()
  lifecycleWin.destroy()
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  if (resultArg) writeFileSync(resultArg.slice('--result-file='.length), JSON.stringify(result))
  win.destroy()
  process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
