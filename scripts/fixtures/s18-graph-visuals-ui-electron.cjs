const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

const renderer = process.argv.find(arg => arg.startsWith('--renderer='))?.split('=')[1] || '2d'
const resultFile = process.argv.find(arg => arg.startsWith('--result-file='))?.slice('--result-file='.length)
const screenshotFile = process.argv.find(arg => arg.startsWith('--screenshot-file='))?.slice('--screenshot-file='.length)
app.commandLine.appendSwitch('force-device-scale-factor', '1')

function bitmapStats(image, samples = []) {
  const { width, height } = image.getSize(), pixels = image.getBitmap(), background = [pixels[0], pixels[1], pixels[2]]
  let hash = 2166136261, changed = 0, minX = width, minY = height, maxX = -1, maxY = -1
  for (let y = 0, offset = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, offset += 4) {
    const b = pixels[offset], g = pixels[offset + 1], r = pixels[offset + 2]
    hash = Math.imul(hash ^ (r + g * 3 + b * 7), 16777619)
    if (Math.abs(b - background[0]) + Math.abs(g - background[1]) + Math.abs(r - background[2]) > 30) { changed += 1; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
  }
  const sampled = samples.map(point => {
    let best = { delta: -1, rgb: background.slice().reverse() }
    for (let y = Math.max(0, Math.round(point.y) - 7); y <= Math.min(height - 1, Math.round(point.y) + 7); y += 1) for (let x = Math.max(0, Math.round(point.x) - 7); x <= Math.min(width - 1, Math.round(point.x) + 7); x += 1) {
      const offset = (y * width + x) * 4, b = pixels[offset], g = pixels[offset + 1], r = pixels[offset + 2], delta = Math.abs(b - background[0]) + Math.abs(g - background[1]) + Math.abs(r - background[2])
      if (delta > best.delta) best = { delta, rgb: [r, g, b] }
    }
    return { ...best, point }
  })
  return { hash: hash >>> 0, changed, background: background.slice().reverse(), sampled, bounds: changed ? { width: maxX - minX + 1, height: maxY - minY + 1 } : { width: 0, height: 0 }, width, height }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: [`--renderer=${renderer}`] } })
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  const result = await win.webContents.executeJavaScript(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const until=async(fn,timeout=6000)=>{const end=performance.now()+timeout;while(performance.now()<end){const value=fn();if(value)return value;await wait(30)}return null};
    document.querySelector('[data-nav="graph"]').click();await until(()=>document.querySelector('[data-test="force-graph-3d"],canvas,[data-test="structure-graph"]'));
    const choose=async(label,text,delay=400)=>{const trigger=document.querySelector('[aria-label="'+label+'"]');if(!trigger)return false;trigger.click();await wait(40);const option=[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.trim().includes(text));option?.click();await wait(delay);return Boolean(option)};window.__visualChoose=choose;
    const ui=()=>JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'))||{mode:'force',rendererPreference:'auto'};
    const canvasStats=()=>{const canvas=document.querySelector('canvas'),ctx=canvas?.getContext('2d');if(!ctx)return null;const d=ctx.getImageData(0,0,canvas.width,canvas.height).data,bg=[d[0],d[1],d[2]];let changed=0,hash=2166136261;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-bg[0])+Math.abs(d[i+1]-bg[1])+Math.abs(d[i+2]-bg[2])>28)changed++;hash=Math.imul(hash^(d[i]+d[i+1]*3+d[i+2]*7),16777619)}return {changed,hash:hash>>>0,width:canvas.width,height:canvas.height}};
    const polygonArea=points=>{const pairs=points.trim().split(/\\s+/).map(pair=>pair.split(',').map(Number));let sum=0;for(let i=0;i<pairs.length;i++){const a=pairs[i],b=pairs[(i+1)%pairs.length];sum+=a[0]*b[1]-b[0]*a[1]}return Math.abs(sum)/2};
    const svgStats=()=>{const svg=document.querySelector('[data-test="structure-graph"] svg');if(!svg)return null;const marks=[...svg.querySelectorAll('.node-mark')],area=marks.reduce((sum,el)=>sum+(el.tagName==='circle'?Math.PI*Number(el.getAttribute('r'))**2:el.tagName==='rect'?Number(el.getAttribute('width'))*Number(el.getAttribute('height')):polygonArea(el.getAttribute('points'))),0);return {hash:[...svg.querySelectorAll('.node-mark,.edge,.selection-ring')].map(el=>el.outerHTML).join(''),area,ringCount:svg.querySelectorAll('.selection-ring').length,shapes:marks.map(el=>el.tagName+':'+(el.getAttribute('points')||el.getAttribute('r')||el.getAttribute('width')))}};
    const settledCanvas=async()=>{if('${renderer}'==='2d'){await until(()=>document.querySelector('.force-graph')?.dataset.labelPhase==='dom'&&document.querySelector('.force-graph .node-label'),6000)}};
    const snapshot=async()=>{await settledCanvas();return canvasStats()||svgStats()};
    const parseRgb=value=>(value.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);
    const labelEvidence=()=>{const structure='${renderer}'==='structures',element=document.querySelector(structure?'[data-test="structure-graph"] .node text':'.force-graph .node-label');if(!element)return null;const style=getComputedStyle(element),surface=document.querySelector('[data-test="structure-graph"]'),surfaceStyle=surface?getComputedStyle(surface):null;return {color:structure?style.fill:style.color,background:structure?surfaceStyle.backgroundColor:style.backgroundColor,inline:element.getAttribute('style'),canvasAppearance:ui().appearance}};
    const nodeEvidence=()=>{
      if('${renderer}'==='structures'){
        const host=document.querySelector('[data-test="structure-graph"]'),background=parseRgb(getComputedStyle(host).backgroundColor);
        const sampled=[...document.querySelectorAll('[data-test="structure-graph"] .node-mark')].map(mark=>{const rgb=parseRgb(getComputedStyle(mark).fill);return {rgb,delta:rgb.reduce((sum,value,index)=>sum+Math.abs(value-(background[index]||0)),0)}});
        return {background,sampled};
      }
      const canvas=document.querySelector('.force-graph canvas'),ctx=canvas?.getContext('2d');if(!canvas||!ctx)return null;
      const data=ctx.getImageData(0,0,canvas.width,canvas.height).data,background=[data[0],data[1],data[2]],rect=canvas.getBoundingClientRect(),scaleX=canvas.width/rect.width,scaleY=canvas.height/rect.height;
      const sampled=[...document.querySelectorAll('.force-graph .node-label')].map(label=>{const x=parseFloat(label.style.left)*scaleX,y=parseFloat(label.style.top)*scaleY;let best={delta:-1,rgb:background};for(let py=Math.max(0,Math.round(y)-8);py<=Math.min(canvas.height-1,Math.round(y)+8);py++)for(let px=Math.max(0,Math.round(x)-8);px<=Math.min(canvas.width-1,Math.round(x)+8);px++){const offset=(py*canvas.width+px)*4,rgb=[data[offset],data[offset+1],data[offset+2]],delta=rgb.reduce((sum,value,index)=>sum+Math.abs(value-background[index]),0);if(delta>best.delta)best={delta,rgb}}return best});
      return {background,sampled};
    };
    const settleLabels=async()=>{'${renderer}'==='2d'&&await until(()=>document.querySelector('.force-graph .node-label'),4000)};
    ${renderer === 'structures' ? "await choose('图布局','纵向树');await until(()=>document.querySelector('[data-test=\"structure-graph\"]'));document.querySelector('[data-graph-node-id=\"branch:b1\"]')?.dispatchEvent(new MouseEvent('click',{bubbles:true}));await wait(60);[...document.querySelectorAll('button')].find(button=>button.textContent.includes('临时展开'))?.click();await until(()=>document.querySelector('[data-graph-node-id=\"entry:e1\"]'));" : ''}
    ${renderer === '2d' ? "await until(()=>document.querySelector('[data-graph-node-id=\"branch:b1\"]'));document.querySelector('[data-graph-node-id=\"branch:b1\"]')?.click();await wait(60);[...document.querySelectorAll('button')].find(button=>button.textContent.includes('临时展开'))?.click();await until(()=>document.querySelector('[data-graph-node-id=\"entry:e1\"]'));await wait(1800);" : ''}
    if('${renderer}'==='3d'){document.querySelector('[data-graph-node-id="branch:b1"]')?.click();await wait(60);[...document.querySelectorAll('button')].find(button=>button.textContent.includes('临时展开'))?.click();await until(()=>document.querySelector('[data-graph-node-id="entry:e1"]'));await wait(1200);const point=id=>{const label=document.querySelector('[data-graph-node-id="'+id+'"]');return {x:parseFloat(label.style.left),y:parseFloat(label.style.top)}};const role=point('role:r1'),branch=point('branch:b1'),entry=point('entry:e1');document.querySelectorAll('.node-label').forEach(label=>label.style.visibility='hidden');const host=document.querySelector('[data-test="force-graph-3d"]'),resources=()=>JSON.parse(host.dataset.resourceCounts);return {renderer:'3d',initial:{mode:ui().mode,rendererPreference:ui().rendererPreference},edgeMidpoints:[{x:(role.x+branch.x)/2,y:(role.y+branch.y)/2},{x:(entry.x+branch.x)/2,y:(entry.y+branch.y)/2}],resourcesBefore:resources(),controls:{style:Boolean(document.querySelector('[aria-label="节点外观"]')),contrast:Boolean(document.querySelector('[aria-label="画布对比度"]'))},errors:window.__errors}}
    const initial={mode:ui().mode,rendererPreference:ui().rendererPreference,view:await snapshot()},styles={};
    for(const [key,label] of [['constellation','星座微光'],['outline','清晰轮廓'],['shape','类型形状']]){await choose('节点外观',label);styles[key]=await snapshot()}
    const sizes={};for(const [key,label] of [['compact','紧凑'],['normal','标准'],['large','大']]){await choose('节点大小',label);sizes[key]=await snapshot()}
    await choose('画布底色','深色');await settleLabels();const darkAppearance={view:await snapshot(),label:labelEvidence(),nodes:nodeEvidence()};await choose('画布底色','纸张');await settleLabels();const paperAppearance={view:await snapshot(),label:labelEvidence(),nodes:nodeEvidence()};
    const structureLayouts={};if('${renderer}'==='structures'){for(const [appearance,appearanceLabel] of [['dark','深色'],['paper','纸张']]){await choose('画布底色',appearanceLabel);for(const [layout,layoutLabel] of [['tree-vertical','纵向树'],['tree-horizontal','横向树'],['radial','径向树'],['mind-map','思维导图']]){await choose('图布局',layoutLabel);structureLayouts[appearance+'-'+layout]={label:labelEvidence(),nodes:nodeEvidence()}}}await choose('图布局','纵向树')}
    await choose('画布对比度','均衡');const balanced=await snapshot();await choose('画布对比度','高对比');const high=await snapshot();
    const surface=document.querySelector('canvas,[data-test="structure-graph"] svg'),rect=surface.getBoundingClientRect();if('${renderer}'==='structures')document.querySelector('[data-test="structure-graph"] .edge')?.dispatchEvent(new MouseEvent('click',{bubbles:true}));else{surface.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:91,isPrimary:true,button:0,clientX:rect.left+2,clientY:rect.top+2}));surface.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:91,isPrimary:true,button:0,clientX:rect.left+2,clientY:rect.top+2}))}await wait(150);const deselected=await snapshot();
    const listbox=document.querySelector('.canvas-a11y[role="listbox"],.a11y[role="listbox"]');listbox.focus();listbox.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Home'}));await wait(250);const selected=await snapshot(),selectedNodeId=listbox.getAttribute('aria-activedescendant');
    return {renderer:'${renderer}',initial,styles,sizes,darkAppearance,paperAppearance,structureLayouts,balanced,high,deselected,selected,selectedNodeId,final:{mode:ui().mode,rendererPreference:ui().rendererPreference},controls:{style:Boolean(document.querySelector('[aria-label="节点外观"]')),contrast:Boolean(document.querySelector('[aria-label="画布对比度"]'))},errors:window.__errors};
  })()`)
  if (renderer === '3d') {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
    const canvasRect = async () => win.webContents.executeJavaScript(`(()=>{document.querySelectorAll('.node-label').forEach(label=>label.style.visibility='hidden');const r=document.querySelector('[data-test="force-graph-3d"] canvas').getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()`)
    const currentEdgeMidpoints = async () => win.webContents.executeJavaScript(`(()=>{const point=id=>{const label=document.querySelector('[data-graph-node-id="'+id+'"]');return {x:parseFloat(label.style.left),y:parseFloat(label.style.top)}},role=point('role:r1'),branch=point('branch:b1'),entry=point('entry:e1');return [{x:(role.x+branch.x)/2,y:(role.y+branch.y)/2},{x:(entry.x+branch.x)/2,y:(entry.y+branch.y)/2}]})()`)
    const currentNodePoints = async () => win.webContents.executeJavaScript(`(()=>['role:r1','branch:b1','entry:e1'].map(id=>{const label=document.querySelector('[data-graph-node-id="'+id+'"]');return {x:parseFloat(label.style.left),y:parseFloat(label.style.top)}}))()`)
    const captureCanvas = async () => bitmapStats(await win.webContents.capturePage(await canvasRect()), await currentEdgeMidpoints())
    const captureNodes = async () => bitmapStats(await win.webContents.capturePage(await canvasRect()), await currentNodePoints())
    const chooseCapture = async (label, text, delay = 700) => { await win.webContents.executeJavaScript(`window.__visualChoose('${label}','${text}',${delay})`); return captureCanvas() }
    result.styles = { constellation: await chooseCapture('节点外观', '星座微光'), outline: await chooseCapture('节点外观', '清晰轮廓'), shape: await chooseCapture('节点外观', '类型形状') }
    result.sizes = { compact: await chooseCapture('节点大小', '紧凑', 1000), normal: await chooseCapture('节点大小', '标准', 1000), large: await chooseCapture('节点大小', '大', 1000) }
    await win.webContents.executeJavaScript(`window.__visualChoose('节点大小','标准',700)`)
    await win.webContents.executeJavaScript(`window.__visualChoose('画布底色','深色',700)`)
    result.darkAppearance = { nodes: await captureNodes(), label: await win.webContents.executeJavaScript(`(()=>{const element=document.querySelector('[data-test="force-graph-3d"] .node-label'),style=getComputedStyle(element);return {color:style.color,background:style.backgroundColor,canvasAppearance:JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).appearance}})()`) }
    if (screenshotFile) { await win.webContents.executeJavaScript(`document.querySelectorAll('.node-label').forEach(label=>label.style.visibility='visible')`); writeFileSync(screenshotFile, (await win.webContents.capturePage()).toPNG()) }
    await win.webContents.executeJavaScript(`window.__visualChoose('画布底色','纸张',700)`)
    result.paperAppearance = { nodes: await captureNodes(), label: await win.webContents.executeJavaScript(`(()=>{const element=document.querySelector('[data-test="force-graph-3d"] .node-label'),style=getComputedStyle(element);return {color:style.color,background:style.backgroundColor,canvasAppearance:JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).appearance}})()`) }
    result.balanced = await chooseCapture('画布对比度', '均衡'); result.high = await chooseCapture('画布对比度', '高对比')
    for (let index = 0; index < 3; index += 1) { await chooseCapture('节点外观', '星座微光'); await chooseCapture('节点外观', '清晰轮廓'); await chooseCapture('画布对比度', '均衡'); await chooseCapture('画布对比度', '高对比') }
    result.resourcesAfter = await win.webContents.executeJavaScript(`JSON.parse(document.querySelector('[data-test="force-graph-3d"]').dataset.resourceCounts)`)
    await win.webContents.executeJavaScript(`(()=>{const canvas=document.querySelector('[data-test="force-graph-3d"] canvas'),r=canvas.getBoundingClientRect();canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:92,isPrimary:true,button:0,clientX:r.left+2,clientY:r.top+2}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:92,isPrimary:true,button:0,clientX:r.left+2,clientY:r.top+2}))})()`); await wait(200); result.deselected = await captureCanvas()
    await win.webContents.executeJavaScript(`(()=>{const listbox=document.querySelector('.canvas-a11y[role="listbox"]');listbox.focus();listbox.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Home'}))})()`); await wait(250); result.selectedNodeId = await win.webContents.executeJavaScript(`document.querySelector('.canvas-a11y[role="listbox"]').getAttribute('aria-activedescendant')`); result.selected = await captureCanvas()
    result.growthResources = []
    for (const count of [100, 500, 1000]) result.growthResources.push(await win.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),host=document.querySelector('[data-test="force-graph-3d"]'),before=host.querySelector('.canvas-a11y').dataset.nodeVersion;window.__largeCount=${count};[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='刷新').click();for(let i=0;i<160&&host.querySelector('.canvas-a11y').dataset.nodeVersion===before;i++)await wait(25);await wait(500);return {count:${count},resources:JSON.parse(host.dataset.resourceCounts)}})()`))
    result.final = await win.webContents.executeJavaScript(`(()=>{const ui=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'));return {mode:ui.mode,rendererPreference:ui.rendererPreference}})()`)
    result.resourcesUnmount = await win.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),host=document.querySelector('[data-test="force-graph-3d"]');document.querySelector('[data-nav="memory"]').click();await wait(300);return {...JSON.parse(host.dataset.resourceCounts),glow:host.dataset.glowActive}})()`)
  }
  if (screenshotFile && renderer !== '3d') { result.captureState = await win.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));[...document.querySelectorAll('button')].filter(button=>button.textContent.trim()==='显示设置').forEach(button=>button.click());await wait(100);const chosen=await window.__visualChoose('画布底色','深色',700);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await wait(300);const surface=document.querySelector('[data-test="structure-graph"]'),label=surface?.querySelector('.node text');return {chosen,appearance:JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).appearance,surface:surface&&getComputedStyle(surface).backgroundColor,label:label&&getComputedStyle(label).fill}})()`); writeFileSync(screenshotFile, (await win.webContents.capturePage()).toPNG()) }
  writeFileSync(resultFile, JSON.stringify(result)); win.destroy(); process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
