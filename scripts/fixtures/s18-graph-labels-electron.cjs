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
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  if (resultArg) writeFileSync(resultArg.slice('--result-file='.length), JSON.stringify(result))
  win.destroy()
  process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
