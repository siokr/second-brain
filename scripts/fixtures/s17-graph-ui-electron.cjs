const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, preload: join(__dirname, 's17-graph-ui-preload.cjs') } })
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  await new Promise(resolve => setTimeout(resolve, 700))
  const result = await win.webContents.executeJavaScript(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms)); document.querySelector('[data-nav="graph"]').click(); await wait(900);
    const canvas=document.querySelector('canvas'); const ctx=canvas.getContext('2d'); const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    const fallback=document.body.textContent.includes('WebGL 不可用，已降级到 2D');
    let changed=0; for(let i=4;i<pixels.length;i+=4)if(pixels[i]!==pixels[0]||pixels[i+1]!==pixels[1]||pixels[i+2]!==pixels[2])changed++;
    const rect=canvas.getBoundingClientRect(); let singleSelected=false;
    for(let gy=40;gy<rect.height-40&&!singleSelected;gy+=16)for(let gx=40;gx<rect.width-40&&!singleSelected;gx+=16){const x=rect.left+gx,y=rect.top+gy;
      canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:x,clientY:y,pointerId:1}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:x,clientY:y,pointerId:1}));await wait(1);
      const text=document.querySelector('[aria-label="关系详情"]')?.textContent??'';singleSelected=/角色甲|分支甲|匿名加密条目/.test(text)}
    singleSelected=singleSelected&&document.querySelector('[data-nav="graph"]').getAttribute('aria-current')==='page';
    for(let i=0;i<3;i++){document.querySelector('[data-nav="memory"]').click();await wait(80);document.querySelector('[data-nav="graph"]').click();await wait(120)}
    document.querySelector('[data-nav="memory"]').click(); await wait(500);
    return {fallback,changed,singleSelected,
      positionWrites:window.__calls.filter(x=>x[0]==='graphSavePosition').length,activeRaf:window.__activeRaf.size,observers:window.__observers,pointerListeners:window.__pointerListeners,
      leaked:document.body.textContent.includes('秘密标题')||JSON.stringify(window.__calls).includes('秘密标题')};
  })()`)
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  if (resultArg) writeFileSync(resultArg.slice('--result-file='.length), JSON.stringify(result))
  win.destroy(); process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
