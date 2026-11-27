const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const resultFile = process.argv.find(value => value.startsWith('--result-file='))?.slice(14)
const layouts = [['tree-vertical', '纵向树'], ['tree-horizontal', '横向树'], ['radial', '径向树'], ['mind-map', '思维导图']]
const openWindows = new Set()
const scratch = mkdtempSync(join(tmpdir(), 's17-graph-performance-'))
app.setPath('userData', join(scratch, 'user-data'))
app.on('window-all-closed', () => {})

async function windowFor(renderer) {
  const win = new BrowserWindow({
    show: false, width: 1200, height: 760,
    webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: [`--renderer=${renderer}`] }
  })
  openWindows.add(win)
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  win.showInactive()
  return win
}

async function runRenderer(renderer, modes) {
  const win = await windowFor(renderer), js = source => win.webContents.executeJavaScript(source), rows = []
  try {
    await js(`document.querySelector('[data-nav="graph"]').click()`); await wait(100)
    for (const [mode, label] of modes) for (const count of [100, 500, 1000]) {
      const row = await js(`(async()=>{
        const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
        const until=async(fn,limit=12000)=>{const end=performance.now()+limit;while(performance.now()<end){if(fn())return;await wait(8)}throw new Error('performance timeout')}
        const paintSamples=async()=>{const values=[];for(let i=0;i<12;i++)await new Promise(resolve=>requestAnimationFrame(t=>{values.push(t);resolve()}));return values}
        const choose=async label=>{const button=document.querySelector('[aria-label="图布局"]');button.click();await wait(16);[...document.querySelectorAll('[data-popover] [role="option"]')].find(item=>item.textContent.includes(label))?.click();await wait(16)}
        ${label ? `await choose(${JSON.stringify(label)});` : ''}
        window.__largeCount=${count};window.__errors.length=0
        const beforeCalls=window.__calls.length,start=performance.now()
        ;[...document.querySelectorAll('button')].find(item=>item.textContent.trim()==='刷新').click()
        const hostSelector=${JSON.stringify(mode === '2d' ? '.force-graph' : mode === '3d' ? '[data-test="force-graph-3d"]' : '[data-test="structure-graph"]')}
        await until(()=>window.__calls.slice(beforeCalls).some(call=>call[0]==='graphQuery')&&document.querySelector(hostSelector)?.querySelectorAll('[role="option"]').length===${count})
        const host=document.querySelector(hostSelector),surface=host.querySelector('canvas,svg')
        if(!surface||surface.getBoundingClientRect().width<=0)throw new Error('renderer surface not ready')
        const readyMs=performance.now()-start
        await until(()=>window.__graphRaf.size===0)
        const idleMs=performance.now()-start
        const interactionStart=performance.now()
        surface.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:300,clientY:300,deltaY:-40}))
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
        const interactionMs=performance.now()-interactionStart
        const samples=await paintSamples(),gaps=samples.slice(1).map((value,index)=>value-samples[index])
        return {count:${count},mode:${JSON.stringify(mode)},readyMs,idleMs,interactionMs,frameSamples:gaps.length,frameAvgMs:gaps.reduce((a,b)=>a+b,0)/gaps.length,frameMaxMs:Math.max(...gaps),dom:host.querySelectorAll('*').length,labels:host.querySelectorAll('.node-label,.node text').length,errors:[...window.__errors]}
      })()`)
      const memory = await js(`window.__memoryInfo()`)
      row.memoryBytes = Math.max(0, memory.private * 1024)
      rows.push(row)
    }
  } finally { win.destroy(); openWindows.delete(win) }
  return rows
}

async function measureDegradation() {
  const win = await windowFor('2d'), js = source => win.webContents.executeJavaScript(source)
  try {
    await js(`document.querySelector('[data-nav="graph"]').click()`); await wait(100)
    return await js(`(async()=>{
      const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),refresh=async count=>{window.__largeCount=count;[...document.querySelectorAll('button')].find(item=>item.textContent.trim()==='刷新').click();for(let i=0;i<600;i++){if(document.querySelectorAll('.force-graph [role="option"]').length===count)return;await wait(10)}throw new Error('degrade timeout')}
      await refresh(1000);const canvas=document.querySelector('.force-graph canvas');for(let i=0;i<12;i++)canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:300,clientY:300,deltaY:-180}));await wait(120);const before=document.querySelectorAll('.force-graph .node-label').length,mode=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).mode
      await refresh(1001);await wait(120);const after=document.querySelectorAll('.force-graph .node-label').length,current=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).mode
      return {count:1001,modePreserved:mode===current,labelsReduced:before>after&&after===0,prompted:Boolean(document.querySelector('[data-test="graph-degradation"]')),rendererDegraded:document.querySelector('.force-graph')?.getAttribute('data-degraded')==='true'}
    })()`)
  } finally { win.destroy(); openWindows.delete(win) }
}

app.whenReady().then(async () => {
  try {
    const results = [...await runRenderer('2d', [['2d', null]]), ...await runRenderer('3d', [['3d', null]]), ...await runRenderer('structures', layouts)]
    writeFileSync(resultFile, JSON.stringify({ results, degradation: await measureDegradation() }))
  } finally { for (const win of openWindows) if (!win.isDestroyed()) win.destroy(); app.quit() }
}).catch(error => { console.error(error?.stack || error); app.exit(1) })
app.on('will-quit', () => { try { rmSync(scratch, { recursive: true, force: true }) } catch {} })
