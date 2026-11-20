const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, preload: join(__dirname, 's17-graph-ui-preload.cjs') } })
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  await new Promise(resolve => setTimeout(resolve, 700))
  const result = await win.webContents.executeJavaScript(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms)); document.querySelector('[data-nav="graph"]').click(); await wait(900);
    let canvas=document.querySelector('canvas'); let ctx=canvas.getContext('2d'); const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    const fallback=document.body.textContent.includes('WebGL 不可用，已降级到 2D');
    let changed=0; for(let i=4;i<pixels.length;i+=4)if(pixels[i]!==pixels[0]||pixels[i+1]!==pixels[1]||pixels[i+2]!==pixels[2])changed++;
    const input=document.querySelector('input[type="search"]'); const query=async value=>{input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));await wait(180)};
    await query('分支');input.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowDown'}));input.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter'}));await wait(20);await query('');
    let rect=canvas.getBoundingClientRect(); const findNode=async(pattern)=>{const id=String(pattern).includes('匿名')?'entry:e1':'branch:b1',known=canvas.graphNodeClientPosition?.(id);if(known){canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:known.x,clientY:known.y,pointerId:1}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:known.x,clientY:known.y,pointerId:1}));await wait(5);return known}canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:rect.left+2,clientY:rect.top+2,pointerId:9}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:rect.left+2,clientY:rect.top+2,pointerId:9}));await wait(5);for(let gy=rect.height/2-120;gy<rect.height/2+120;gy+=8)for(let gx=rect.width/2-120;gx<rect.width/2+120;gx+=8){const x=rect.left+gx,y=rect.top+gy;
      canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:x,clientY:y,pointerId:1}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:x,clientY:y,pointerId:1}));await wait(1);
      const text=document.querySelector('[aria-label="关系详情"]')?.textContent??'';if(pattern.test(text)&&!text.includes('已选择连线'))return{x,y};await wait(3)}return null};
    const selectedBySearch=document.querySelector('[aria-label="关系详情"]')?.textContent.includes('分支甲');
    const temporaryButton=[...document.querySelectorAll('[aria-label="关系详情"] button')].find(b=>b.textContent.includes('临时展开'));temporaryButton?.click();await wait(220);
    const temporaryExpanded=window.__calls.some(x=>x[0]==='graphQuery'&&x[1].expandedBranchIds?.includes('b1'));
    const pin=[...document.querySelectorAll('[aria-label="关系详情"] button')].find(b=>b.textContent.includes('固定展开'));pin?.click();await wait(220);
    const pinned=window.__calls.some(x=>x[0]==='graphSetExpanded'&&x[1].pinned===true);
    const unpin=[...document.querySelectorAll('[aria-label="关系详情"] button')].find(b=>b.textContent.includes('取消固定'));unpin?.click();await wait(220);
    const unpinned=window.__calls.some(x=>x[0]==='graphSetExpanded'&&x[1].pinned===false);
    const branchPoint=await findNode(/分支甲/); const singleSelected=selectedBySearch&&Boolean(branchPoint)&&document.querySelector('[data-nav="graph"]').getAttribute('aria-current')==='page';
    await query('秘密');input.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowDown'}));input.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter'}));await wait(20);
    const unlockedTitle=document.querySelector('[aria-label="关系详情"]')?.textContent.includes('秘密标题');
    await query('');window.__locked=true;[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='刷新').click();await wait(220);
    const lockedAnonymous=document.querySelector('[aria-label="关系详情"]')?.textContent.includes('匿名加密条目')&&!document.querySelector('[aria-label="关系详情"]')?.textContent.includes('秘密标题');
    input.value='不存在';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowDown'}));input.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter'}));await wait(220);
    const searchSafe=window.__errors.length===0&&!document.querySelector('.search ul');await query('');canvas=document.querySelector('canvas');ctx=canvas.getContext('2d');rect=canvas.getBoundingClientRect();await wait(180);
    const dragPoint=await findNode(/分支甲/);if(dragPoint){canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:dragPoint.x,clientY:dragPoint.y,pointerId:2}));canvas.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:dragPoint.x+40,clientY:dragPoint.y+30,pointerId:2}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:dragPoint.x+40,clientY:dragPoint.y+30,pointerId:2}));await wait(40)}
    const fixAt=p=>{canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:p.x,clientY:p.y,pointerId:7}));canvas.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:p.x+3,clientY:p.y+3,pointerId:7}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:p.x+3,clientY:p.y+3,pointerId:7}));p.x+=3;p.y+=3};
    const edgeEntry=await findNode(/匿名加密条目/);if(edgeEntry)fixAt(edgeEntry);const edgeBranch=await findNode(/分支甲/);if(edgeBranch)fixAt(edgeBranch);let edgeReadable=false,edgeText='',edgeHit='';let edgePoint=canvas.graphEdgeClientPosition?.('x1');if(edgePoint){const origin={...edgePoint};search:for(let dy=-30;dy<=30;dy+=3)for(let dx=-30;dx<=30;dx+=3)if(canvas.graphHitClientPosition?.(origin.x+dx,origin.y+dy)==='edge:x1'){edgePoint={x:origin.x+dx,y:origin.y+dy};break search}canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,buttons:1,clientX:edgePoint.x,clientY:edgePoint.y,pointerId:13}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,buttons:0,clientX:edgePoint.x,clientY:edgePoint.y,pointerId:13}));await wait(80);edgeHit=canvas.dataset.graphHit;edgeText=document.querySelector('[aria-label="关系详情"]')?.textContent||'';edgeReadable=edgeText.includes('已选择连线')&&edgeText.includes('可读备注')&&edgeText.includes('e1')}
    const openPoint=await findNode(/分支甲/);const beforeDouble=document.querySelector('[aria-label="关系详情"]')?.textContent||'';if(openPoint){canvas.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,detail:2,clientX:openPoint.x,clientY:openPoint.y}));await wait(100)}const doubleOpened=document.querySelector('[data-nav="memory"]').getAttribute('aria-current')==='page';
    if(doubleOpened){document.querySelector('[data-nav="graph"]').click();await wait(300);canvas=document.querySelector('canvas');ctx=canvas.getContext('2d');rect=canvas.getBoundingClientRect()}
    const choose=async(label,text)=>{const trigger=document.querySelector('[aria-label="'+label+'"]');trigger.click();await wait(40);const option=[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.includes(text));option?.click();await wait(220);return Boolean(option)};
    const callStart=window.__calls.length;document.querySelector('[data-test="show-parent"]').click();await wait(180);document.querySelector('[data-test="show-reference"]').click();await wait(180);const filterCalls=window.__calls.slice(callStart).filter(x=>x[0]==='graphQuery').map(x=>x[1]);const filtersApplied=filterCalls.some(x=>x.showParentEdges===false)&&filterCalls.some(x=>x.showReferenceEdges===false);
    await choose('邻接跳数','1 跳');const hopsApplied=window.__calls.some(x=>x[0]==='graphQuery'&&x[1].hops===1);
    const pixelSum=()=>{const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let sum=0;for(let i=0;i<d.length;i+=4)sum=(sum+d[i]+d[i+1]*3+d[i+2]*7)>>>0;return sum};
    const sizeBefore=pixelSum();await choose('节点大小','大');const sizeAfter=pixelSum();const sizeChanged=sizeBefore!==sizeAfter&&JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).nodeSize==='large';
    const themeBefore=pixelSum();await choose('图配色','类型');const themeAfter=pixelSum();const themeChanged=themeBefore!==themeAfter&&JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).theme==='kind';
    const panBefore=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).camera;canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:rect.left+5,clientY:rect.top+5,pointerId:21}));canvas.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:rect.left+35,clientY:rect.top+25,pointerId:21}));canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:rect.left+35,clientY:rect.top+25,pointerId:21}));await wait(100);const panAfter=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).camera;const panned=panAfter.x!==panBefore.x||panAfter.y!==panBefore.y;
    const beforeCamera=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).camera.k;canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:rect.left+60,clientY:rect.top+60,deltaY:-300}));await wait(120);
    const afterCamera=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).camera.k;const zoomed=afterCamera>beforeCamera;
    const beforeColor=Array.from(ctx.getImageData(0,0,1,1).data);const appearance=document.querySelector('[aria-label="画布底色"]');appearance.click();await wait(80);const paper=[...document.querySelectorAll('[role="option"]')].find(b=>b.textContent.includes('纸张'));paper?.click();await wait(300);
    const afterColor=Array.from(ctx.getImageData(0,0,1,1).data),afterAppearance=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).appearance;const appearanceRedraw=beforeColor.join()!=afterColor.join()&&afterColor[0]>200;
    for(let i=0;i<3;i++){document.querySelector('[data-nav="memory"]').click();await wait(80);document.querySelector('[data-nav="graph"]').click();await wait(120)}
    document.querySelector('[data-nav="memory"]').click(); await wait(500);
    return {fallback,changed,singleSelected,temporaryExpanded,pinned,unpinned,unlockedTitle,lockedAnonymous,searchSafe,filtersApplied,hopsApplied,sizeChanged,themeChanged,panned,zoomed,appearanceRedraw,afterAppearance,beforeColor,afterColor,beforeCamera,afterCamera,edgeReadable,edgeText,edgeHit,edgeEntry,edgeBranch,edgePoint,edgePoints:[Boolean(edgeEntry),Boolean(edgeBranch)],doubleOpened,openPointFound:Boolean(openPoint),beforeDouble,
      positionWrites:window.__calls.filter(x=>x[0]==='graphSavePosition').length,activeRaf:window.__activeRaf.size,observers:window.__observers,pointerListeners:window.__pointerListeners,
      leaked:document.body.textContent.includes('秘密标题'),errors:window.__errors};
  })()`)
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  if (resultArg) writeFileSync(resultArg.slice('--result-file='.length), JSON.stringify(result))
  win.destroy(); process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
