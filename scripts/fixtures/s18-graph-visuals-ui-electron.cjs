const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

const renderer = process.argv.find(arg => arg.startsWith('--renderer='))?.split('=')[1] || '2d'
const resultFile = process.argv.find(arg => arg.startsWith('--result-file='))?.slice('--result-file='.length)
app.commandLine.appendSwitch('force-device-scale-factor', '1')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 760,
    webPreferences: {
      contextIsolation: false,
      preload: join(__dirname, 's17-graph-ui-preload.cjs'),
      additionalArguments: [`--renderer=${renderer}`]
    }
  })
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  const result = await win.webContents.executeJavaScript(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const until=async(fn,timeout=6000)=>{const end=performance.now()+timeout;while(performance.now()<end){const value=fn();if(value)return value;await wait(30)}return null};
    document.querySelector('[data-nav="graph"]').click();
    await until(()=>document.querySelector('[data-test="force-graph-3d"],canvas,[data-test="structure-graph"]'));
    const choose=async(label,text)=>{const trigger=document.querySelector('[aria-label="'+label+'"]');if(!trigger)return false;trigger.click();await wait(40);const option=[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.trim().includes(text));option?.click();await wait(350);return Boolean(option)};
    const ui=()=>JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'))||{mode:'force',rendererPreference:'auto'};
    const canvasStats=()=>{const canvas=document.querySelector('canvas');if(!canvas)return null;const ctx=canvas.getContext('2d');if(!ctx){const data=canvas.toDataURL();let hash=2166136261;for(let i=0;i<data.length;i++)hash=Math.imul(hash^data.charCodeAt(i),16777619);return {webgl:true,hash:hash>>>0,bytes:data.length}}const d=ctx.getImageData(0,0,canvas.width,canvas.height).data,bg=[d[0],d[1],d[2]],counts={changed:0,bright:0};let hash=2166136261;for(let i=0;i<d.length;i+=4){const delta=Math.abs(d[i]-bg[0])+Math.abs(d[i+1]-bg[1])+Math.abs(d[i+2]-bg[2]);if(delta>28)counts.changed++;if(d[i]+d[i+1]+d[i+2]>650)counts.bright++;hash=Math.imul(hash^(d[i]+d[i+1]*3+d[i+2]*7),16777619)}return {...counts,hash:hash>>>0}};
    const svgStats=()=>{const svg=document.querySelector('[data-test="structure-graph"] svg');if(!svg)return null;return {html:svg.innerHTML,shapes:[...svg.querySelectorAll('[data-graph-node-id] > *:not(text)')].map(el=>el.tagName+':'+(el.getAttribute('d')||el.getAttribute('points')||el.getAttribute('r')||''))}};
    const snapshot=()=>canvasStats()||svgStats()||{html:document.querySelector('[data-test="force-graph-3d"]')?.innerHTML||''};
    document.querySelector('[aria-label="显示设置"]')?.click();await wait(80);${renderer === 'structures' ? "await choose('图布局','纵向树');await until(()=>document.querySelector('[data-test=\"structure-graph\"]'));document.querySelector('[data-graph-node-id=\"branch:b1\"]')?.dispatchEvent(new MouseEvent('click',{bubbles:true}));await wait(60);[...document.querySelectorAll('button')].find(button=>button.textContent.includes('临时展开'))?.click();await until(()=>document.querySelector('[data-graph-node-id=\"entry:e1\"]'));" : ''}
    const initial={mode:ui().mode,rendererPreference:ui().rendererPreference,view:snapshot()};
    const styles={};for(const [key,label] of [['constellation','星座微光'],['outline','清晰轮廓'],['shape','类型形状']]){await choose('节点外观',label);styles[key]=snapshot()}
    const sizes={};for(const [key,label] of [['compact','紧凑'],['normal','标准'],['large','大']]){await choose('节点大小',label);sizes[key]=snapshot()}
    await choose('画布对比度','均衡');const balanced=snapshot();await choose('画布对比度','高对比');const high=snapshot();
    const surface=document.querySelector('canvas,[data-test="structure-graph"] svg'),rect=surface?.getBoundingClientRect();if(surface&&rect){surface.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:91,clientX:rect.left+2,clientY:rect.top+2}));surface.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:91,clientX:rect.left+2,clientY:rect.top+2}));await wait(120)}const deselected=snapshot();
    const listbox=document.querySelector('.canvas-a11y[role="listbox"],.a11y[role="listbox"]');listbox?.focus();listbox?.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Home'}));await wait(250);const selectedHome=snapshot();listbox?.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'End'}));await wait(250);const selected=snapshot();
    return {renderer:'${renderer}',initial,styles,sizes,balanced,high,deselected,selectedHome,selected,final:{mode:ui().mode,rendererPreference:ui().rendererPreference},controls:{style:Boolean(document.querySelector('[aria-label="节点外观"]')),contrast:Boolean(document.querySelector('[aria-label="画布对比度"]'))},errors:window.__errors};
  })()`)
  if (renderer === '3d') {
    const capture = async (label, text) => {
      await win.webContents.executeJavaScript(`(async()=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),trigger=document.querySelector('[aria-label="${label}"]');trigger.click();await wait(40);[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.trim().includes('${text}'))?.click();await wait(350)})()`)
      const bytes = (await win.webContents.capturePage()).toPNG(); let hash = 2166136261
      for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619)
      return { screenHash: hash >>> 0, bytes: bytes.length }
    }
    result.styles = { constellation: await capture('节点外观', '星座微光'), outline: await capture('节点外观', '清晰轮廓'), shape: await capture('节点外观', '类型形状') }
    result.sizes = { compact: await capture('节点大小', '紧凑'), normal: await capture('节点大小', '标准'), large: await capture('节点大小', '大') }
    result.balanced = await capture('画布对比度', '均衡'); result.high = await capture('画布对比度', '高对比')
    result.selectedHome = await win.webContents.executeJavaScript(`document.querySelector('.canvas-a11y[role="listbox"]').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Home'}));true`).then(async () => { await new Promise(resolve => setTimeout(resolve, 250)); const bytes = (await win.webContents.capturePage()).toPNG(); return { screenHash: bytes.reduce((hash, byte) => Math.imul(hash ^ byte, 16777619), 2166136261) >>> 0, bytes: bytes.length } })
    result.selected = await win.webContents.executeJavaScript(`document.querySelector('.canvas-a11y[role="listbox"]').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'End'}));true`).then(async () => { await new Promise(resolve => setTimeout(resolve, 250)); const bytes = (await win.webContents.capturePage()).toPNG(); return { screenHash: bytes.reduce((hash, byte) => Math.imul(hash ^ byte, 16777619), 2166136261) >>> 0, bytes: bytes.length } })
    result.webglCaptureBytes = result.high.bytes
  }
  writeFileSync(resultFile, JSON.stringify(result))
  win.destroy(); process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
