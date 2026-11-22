const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, webPreferences: { contextIsolation: false, preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: ['--renderer=structures'] } })
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  const result = await win.webContents.executeJavaScript(`(async()=>{
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const until=async(fn,timeout=5000)=>{const end=performance.now()+timeout;while(performance.now()<end){const value=fn();if(value)return value;await wait(25)}return null};
    document.querySelector('[data-nav="graph"]').click();
    await until(()=>document.querySelector('[aria-label="图布局"]'));
    window.__structureColorFixture=true;
    window.__positions.set('role:r1\0branch:b1',{x:17,y:23,z:31});
    [...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='刷新')?.click();await wait(220);
    const choose=async label=>{const trigger=document.querySelector('[aria-label="图布局"]');trigger.click();await wait(30);const option=[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.trim()===label);option?.click();await until(()=>document.querySelector('[data-test="structure-graph"]'));await wait(100);return Boolean(option)};
    await choose('纵向树');document.querySelector('[data-graph-node-id="branch:b1"]')?.dispatchEvent(new MouseEvent('click',{bubbles:true}));await wait(20);[...document.querySelectorAll('[aria-label="关系详情"] button')].find(button=>button.textContent.includes('临时展开'))?.click();await wait(250);
    const modes=[];
    for(const [value,label] of [['tree-vertical','纵向树'],['tree-horizontal','横向树'],['radial','径向树'],['mind-map','思维导图']]){
      const chosen=await choose(label),host=document.querySelector('[data-test="structure-graph"]'),svg=host?.querySelector('svg');
      const circles=[...host.querySelectorAll('.node circle')],paths=[...host.querySelectorAll('path.edge')],points=[...host.querySelectorAll('.node')].map(node=>node.getAttribute('transform'));
      const geometry=circles.length>=3&&paths.length>=2&&new Set(points).size===points.length&&!host.querySelector('foreignObject,rect.card');
      const reference=Boolean(host.querySelector('path.reference'));
      const firstNode=host.querySelector('.node');firstNode?.dispatchEvent(new MouseEvent('click',{bubbles:true}));await wait(30);
      const selected=Boolean(host.querySelector('.node.selected'))&&document.querySelector('[aria-label="关系详情"]')?.textContent.includes('角色');
      const edge=host.querySelector('path.edge');edge?.dispatchEvent(new MouseEvent('click',{bubbles:true}));await wait(30);
      const edgeSelected=Boolean(host.querySelector('path.edge.selected'))&&document.querySelector('[aria-label="关系详情"]')?.textContent.includes('已选择连线');
      const list=host.querySelector('[role="listbox"]');list.focus();list.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'End'}));await wait(20);
      const keyboard=Boolean(list.getAttribute('aria-activedescendant'))&&document.activeElement===list;
      const before=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).camera.k;svg.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:400,clientY:300,deltaY:before>.21?200:-200}));await wait(30);const after=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).camera.k;
      modes.push({value,geometry,reference,selected,edgeSelected,keyboard,zoom:after!==before,counts:[circles.length,paths.length,new Set(points).size,points.length],points});
    }
    await choose('纵向树');let structure=document.querySelector('[data-test="structure-graph"]'),svg=structure.querySelector('svg'),graphGroup=svg.querySelector(':scope > g');
    const fitBefore=graphGroup.getAttribute('transform'),rect=svg.getBoundingClientRect();svg.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:rect.left+300,clientY:rect.top+240,deltaY:-350}));svg.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:rect.left+20,clientY:rect.top+20,pointerId:41,button:0}));svg.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:rect.left+90,clientY:rect.top+70,pointerId:41,buttons:1}));svg.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,clientX:rect.left+90,clientY:rect.top+70,pointerId:41}));await wait(30);const fitDeviated=graphGroup.getAttribute('transform')!==fitBefore;structure.querySelector('button.fit').click();await wait(30);const fitRestored=graphGroup.getAttribute('transform')===fitBefore;
    window.__largeCount=40;[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='刷新')?.click();await wait(250);structure=document.querySelector('[data-test="structure-graph"]');svg=structure.querySelector('svg');svg.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:400,clientY:300,deltaY:1200}));await wait(30);const hoverTarget=document.querySelector('[data-graph-node-id="entry:large-20"]'),labelsBefore=hoverTarget.querySelectorAll('text').length;hoverTarget.dispatchEvent(new PointerEvent('pointerenter',{bubbles:false}));await wait(20);const labelsHover=hoverTarget.querySelectorAll('text').length;hoverTarget.dispatchEvent(new PointerEvent('pointerleave',{bubbles:false}));await wait(20);const labelsLeave=hoverTarget.querySelectorAll('text').length;const progressiveHover=labelsBefore===0&&labelsHover===1&&labelsLeave===0;
    window.__largeCount=0;[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='刷新')?.click();await wait(250);
    await choose('纵向树');const branch=document.querySelector('[data-graph-node-id="branch:b1"]');branch?.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}));await wait(100);
    const opened=document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page';
    document.querySelector('[data-nav="graph"]').click();await wait(300);await choose('径向树');
    const chooseTheme=async label=>{const theme=document.querySelector('[aria-label="图配色"]');theme.click();await wait(20);[...document.querySelectorAll('[data-popover] [role="option"]')].find(item=>item.textContent.includes(label))?.click();await wait(40)};
    const fills=()=>Object.fromEntries(['role:r1','role:r2','branch:b1','branch:b2'].map(id=>[id,getComputedStyle(document.querySelector('[data-graph-node-id="'+id+'"] circle')).fill]));await chooseTheme('角色');const roleFills=fills();await chooseTheme('类型');const kindFills=fills();const colorTheme=roleFills['branch:b1']!==roleFills['branch:b2']&&kindFills['branch:b1']===kindFills['branch:b2']&&kindFills['branch:b1']!==roleFills['branch:b1']&&kindFills['role:r1']!==kindFills['branch:b1'];
    const appearance=document.querySelector('[aria-label="画布底色"]'),visual=()=>{const host=document.querySelector('[data-test="structure-graph"]');return {background:getComputedStyle(host).backgroundColor,node:getComputedStyle(host.querySelector('.node circle')).fill,line:getComputedStyle(host.querySelector('.edge')).stroke}};appearance.click();await wait(20);[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.includes('纸张'))?.click();await wait(40);const paper=visual();appearance.click();await wait(20);[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.includes('深色'))?.click();await wait(40);const dark=visual();const themed=paper.background!==dark.background&&paper.node!==dark.node&&paper.line!==dark.line;
    const list=document.querySelector('[data-test="structure-graph"] [role="listbox"]');list.focus();list.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Home'}));list.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowRight'}));await wait(20);const keyboardSelected=document.querySelector('[aria-label="关系详情"]')?.textContent.includes('分支甲');list.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter'}));await wait(100);const keyboardOpened=document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page';document.querySelector('[data-nav="graph"]').click();await wait(300);
    await choose('力导向');await wait(400);document.querySelector('[data-graph-node-id="branch:b1"]')?.click();await wait(30);const pinVisible=document.querySelector('[aria-label="关系详情"]')?.textContent.includes('取消固定位置');
    return {modes,opened,themed,colorTheme,roleFills,kindFills,paper,dark,fitDeviated,fitRestored,progressiveHover,keyboardSelected,keyboardOpened,pinVisible,pinPreserved:window.__positions.get('role:r1\0branch:b1')?.z===31,positionWrites:window.__calls.filter(call=>call[0]==='graphSavePosition').length,errors:window.__errors};
  })()`)
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  if (resultArg) writeFileSync(resultArg.slice('--result-file='.length), JSON.stringify(result))
  win.destroy(); process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
