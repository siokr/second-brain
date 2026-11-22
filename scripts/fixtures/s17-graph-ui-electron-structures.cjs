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
    window.__positions.set('role:r1\0branch:b1',{x:17,y:23,z:31});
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
    await choose('纵向树');const branch=document.querySelector('[data-graph-node-id="branch:b1"]');branch?.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,detail:2}));await wait(100);
    const opened=document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page';
    document.querySelector('[data-nav="graph"]').click();await wait(300);await choose('径向树');
    const theme=document.querySelector('[aria-label="图配色"]');theme.click();await wait(20);[...document.querySelectorAll('[role="option"]')].find(item=>item.textContent.includes('类型'))?.click();await wait(40);
    const themed=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).theme==='kind';
    return {modes,opened,themed,pinPreserved:window.__positions.get('role:r1\0branch:b1')?.z===31,positionWrites:window.__calls.filter(call=>call[0]==='graphSavePosition').length,errors:window.__errors};
  })()`)
  const resultArg = process.argv.find(arg => arg.startsWith('--result-file='))
  if (resultArg) writeFileSync(resultArg.slice('--result-file='.length), JSON.stringify(result))
  win.destroy(); process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
