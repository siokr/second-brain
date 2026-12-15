const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const resultFile = process.argv.find(value => value.startsWith('--result-file='))?.slice(14)
const scenarios = [
  ['2d', '2d', null], ['3d', '3d', null],
  ['structures', 'tree-vertical', '纵向树'], ['structures', 'tree-horizontal', '横向树'],
  ['structures', 'radial', '径向树'], ['structures', 'mind-map', '思维导图']
]
const scratch = mkdtempSync(join(tmpdir(), 's17-graph-performance-'))
const openWindows = new Set()
app.setPath('userData', join(scratch, 'user-data'))
app.on('window-all-closed', () => {})

function percentile(values, ratio) {
  if (!values.length) return 0
  const ordered = [...values].sort((a, b) => a - b)
  return ordered[Math.min(ordered.length - 1, Math.floor((ordered.length - 1) * ratio))]
}

async function windowFor(renderer) {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: [`--renderer=${renderer}`, '--performance-fixture'] } })
  openWindows.add(win)
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  win.showInactive()
  return win
}

async function runScenario(renderer, mode, label, count) {
  const win = await windowFor(renderer), js = source => win.webContents.executeJavaScript(source)
  try {
    const row = await js(`(async()=>{
      const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
      const until=async(fn,limit=12000)=>{const end=performance.now()+limit;while(performance.now()<end){if(fn())return;await wait(8)}throw new Error('performance timeout')}
      document.querySelector('[data-nav="graph"]').click();await wait(50);
      ${label ? `await (async()=>{const button=document.querySelector('[aria-label="图布局"]');button.click();await wait(20);[...document.querySelectorAll('[data-popover] [role="option"]')].find(item=>item.textContent.includes(${JSON.stringify(label)}))?.click();await wait(20)})()` : ''}
      window.__largeCount=${count};window.__errors.length=0;window.__graphFrameDurations.length=0
      const beforeCalls=window.__calls.length,start=performance.now()
      ;[...document.querySelectorAll('button')].find(item=>item.textContent.trim()==='刷新').click()
      const hostSelector=${JSON.stringify(mode === '2d' ? '.force-graph' : mode === '3d' ? '[data-test="force-graph-3d"]' : '[data-test="structure-graph"]')}
      await until(()=>window.__calls.slice(beforeCalls).some(call=>call[0]==='graphQuery')&&document.querySelector(hostSelector)?.querySelectorAll('[role="option"]').length===${count})
      await wait(120)
      const host=document.querySelector(hostSelector),surface=host.querySelector('canvas,svg'),counts=(document.querySelector('.graph-panel .title')?.textContent.match(/\\d+/g)||[]).map(Number)
      const graph=window.__lastGraph,ids=new Set(graph.nodes.map(node=>node.id)),invalidEndpoints=graph.edges.filter(edge=>!ids.has(edge.source)||!ids.has(edge.target)).length,parentByTarget=new Map(graph.edges.filter(edge=>edge.kind==='parent').map(edge=>[edge.target,edge.source]));let maxParentDepth=0;for(const node of graph.nodes){let depth=0,current=node.id,seen=new Set();while(parentByTarget.has(current)&&!seen.has(current)){seen.add(current);current=parentByTarget.get(current);depth++}maxParentDepth=Math.max(maxParentDepth,depth)}
      if(!surface||surface.getBoundingClientRect().width<=0)throw new Error('renderer surface not ready')
      const readyMs=performance.now()-start,readyNodes=counts[0]||0,readyEdges=counts[1]||0
      await until(()=>window.__graphRaf.size===0)
      const idleMs=performance.now()-start,activeDurations=window.__graphFrameDurations.map(sample=>sample.duration)
      const stored=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'))||{};stored.camera??={x:0,y:0,k:1};stored.camera3d??={yaw:0,pitch:0,distance:180,targetX:0,targetY:0,targetZ:0};localStorage.setItem('second-brain:graph-ui:v1',JSON.stringify(stored));const svgScale=Number(surface.querySelector('g')?.getAttribute('transform')?.match(/scale\\(([^)]+)/)?.[1]);const before=${JSON.stringify(mode)}==='3d'?stored.camera3d.distance:${JSON.stringify(mode)}==='2d'?stored.camera.k:svgScale
      window.__graphFrameDurations.length=0
      return {count:${count},mode:${JSON.stringify(mode)},readyMs,idleMs,beforeInteraction:before,readyNodes,readyEdges,invalidEndpoints,maxParentDepth,activeDurations,dom:host.querySelectorAll('*').length,svgNodes:host.querySelectorAll('.node').length,svgEdges:host.querySelectorAll('.edge').length,errors:[...window.__errors],rect:(()=>{const r=surface.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()}
    })()`)
    const x = row.rect.x + Math.floor(row.rect.width / 2), y = row.rect.y + Math.floor(row.rect.height / 2)
    win.show(); win.focus(); await wait(30)
    const beforeInteractionPixels = (await win.webContents.capturePage(row.rect)).toBitmap()
    await js(`(()=>{const surface=document.querySelector(${JSON.stringify(mode === '2d' ? '.force-graph canvas' : mode === '3d' ? '[data-test="force-graph-3d"] canvas' : '[data-test="structure-graph"] svg')}),value=()=>{const stored=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'))||{};return ${JSON.stringify(mode)}==='3d'?stored.camera3d?.distance:${JSON.stringify(mode)}==='2d'?stored.camera?.k:Number(surface.querySelector('g')?.getAttribute('transform')?.match(/scale\\(([^)]+)/)?.[1])},beforeFrames=window.__graphFrameDurations.length;window.__interactionResult=new Promise(resolve=>surface.addEventListener('wheel',()=>{const started=performance.now();requestAnimationFrame(()=>requestAnimationFrame(()=>resolve({duration:performance.now()-started,after:value(),graphFrameCompleted:window.__graphFrameDurations.length>beforeFrames,durations:window.__graphFrameDurations.slice(beforeFrames).map(sample=>sample.duration)})))},{once:true,capture:true}));return true})()`)
    win.webContents.debugger.attach('1.3')
    try { await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: -80 }) }
    finally { win.webContents.debugger.detach() }
    const interaction = await js(`window.__interactionResult`)
    row.interactionMs = interaction.duration
    row.interactionChanged = Number.isFinite(interaction.after) && Math.abs(row.beforeInteraction - interaction.after) > .0001
    row.interactionEvidence = { before: row.beforeInteraction, after: interaction.after, graphFrameCompleted: interaction.graphFrameCompleted, source: 'cdp-wheel-to-post-render-paint' }
    row.frameDurations = [...row.activeDurations, ...interaction.durations]
    const image = await win.webContents.capturePage(row.rect), pixels = image.toBitmap()
    let changedPixels = 0, interactionPixelDelta = 0
    for (let index = 4; index < pixels.length; index += 4) { if (pixels[index] !== pixels[0] || pixels[index + 1] !== pixels[1] || pixels[index + 2] !== pixels[2]) changedPixels += 1; if (pixels[index] !== beforeInteractionPixels[index] || pixels[index + 1] !== beforeInteractionPixels[index + 1] || pixels[index + 2] !== beforeInteractionPixels[index + 2]) interactionPixelDelta += 1 }
    const memory = await js(`window.__memoryInfo()`), durations = row.frameDurations
    delete row.frameDurations; delete row.activeDurations; delete row.beforeInteraction; delete row.rect
    return { ...row, drawnPixels: changedPixels, interactionPixelDelta, frameSamples: durations.length, frameP50Ms: percentile(durations, .5), frameP95Ms: percentile(durations, .95), frameMaxMs: durations.length ? Math.max(...durations) : 0, frameSource: durations.length ? 'component-raf-callback' : 'synchronous-svg', memoryBytes: memory.private * 1024, memoryScope: 'isolated-renderer-private' }
  } catch (error) { throw new Error(`${mode}/${count}: ${error?.message || error}`) }
  finally { win.destroy(); openWindows.delete(win) }
}

async function measureDegradation() {
  const win = await windowFor('2d'), js = source => win.webContents.executeJavaScript(source)
  try {
    return await js(`(async()=>{const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),until=async(fn,timeout=6000)=>{const end=performance.now()+timeout;while(performance.now()<end){const value=fn();if(value)return value;await wait(10)}return null},refresh=async count=>{window.__largeCount=count;[...document.querySelectorAll('button')].find(item=>item.textContent.trim()==='刷新').click();if(await until(()=>document.querySelectorAll('.force-graph [role="option"]').length===count))return;throw new Error('degrade timeout')};document.querySelector('[data-nav="graph"]').click();await wait(50);await refresh(1000);const canvas=document.querySelector('.force-graph canvas');for(let i=0;i<12;i++)canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:300,clientY:300,deltaY:-180}));await until(()=>document.querySelector('.force-graph')?.getAttribute('data-label-phase')==='dom'&&document.querySelectorAll('.force-graph .node-label').length>0);const before=document.querySelectorAll('.force-graph .node-label').length,mode=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).mode;await refresh(1001);await until(()=>document.querySelector('.force-graph')?.getAttribute('data-degraded')==='true'&&document.querySelector('.force-graph')?.getAttribute('data-label-phase')==='dom');if(!await until(()=>document.querySelectorAll('.force-graph .node-label').length===0))throw new Error('degraded labels did not clear');const after=document.querySelectorAll('.force-graph .node-label').length,current=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).mode;return {count:1001,modePreserved:mode===current,labelsReduced:before>after&&after===0,prompted:Boolean(document.querySelector('[data-test="graph-degradation"]')),rendererDegraded:document.querySelector('.force-graph')?.getAttribute('data-degraded')==='true'}})()`)
  } finally { win.destroy(); openWindows.delete(win) }
}

app.whenReady().then(async () => {
  try {
    const results = []
    for (const [renderer, mode, label] of scenarios) for (const count of [100, 500, 1000]) results.push(await runScenario(renderer, mode, label, count))
    writeFileSync(resultFile, JSON.stringify({ results, degradation: await measureDegradation() }))
  } finally { for (const win of openWindows) if (!win.isDestroyed()) win.destroy(); app.quit() }
}).catch(error => { console.error(error?.stack || error); app.exit(1) })
app.on('will-quit', () => { try { rmSync(scratch, { recursive: true, force: true }) } catch {} })
