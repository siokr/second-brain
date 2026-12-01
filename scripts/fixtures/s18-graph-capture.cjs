const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9)
const scenarios = [
  { name: 's18-graph-workbench-paper.png', appearance: 'paper', contrast: 'balanced', rendererPreference: '2d' },
  { name: 's18-graph-constellation-dark.png', appearance: 'dark', contrast: 'balanced', rendererPreference: '2d' },
  { name: 's18-graph-high-contrast.png', appearance: 'dark', contrast: 'high', rendererPreference: '2d' }
]

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, backgroundColor: '#10141d', webPreferences: {
    contextIsolation: false, backgroundThrottling: false,
    preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: ['--performance-fixture']
  } })
  try {
    for (const scenario of scenarios) {
      await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
      await win.webContents.executeJavaScript(`(()=>{localStorage.setItem('second-brain:graph-ui:v1',JSON.stringify(${JSON.stringify({ mode: 'force', nodeStyle: 'constellation', nodeSize: 'compact', workbenchTab: 'settings' })}));return true})()`)
      await win.reload()
      win.show(); win.focus()
      await win.webContents.executeJavaScript(`(async()=>{
        const wait=ms=>new Promise(r=>setTimeout(r,ms));const until=async(fn,t=15000)=>{const end=performance.now()+t;while(performance.now()<end){const v=fn();if(v)return v;await wait(30)}throw new Error('CHECK_CAPTURE_READY')}
        const prefs=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'));Object.assign(prefs,${JSON.stringify(scenario)});delete prefs.name;localStorage.setItem('second-brain:graph-ui:v1',JSON.stringify(prefs));
        document.querySelector('[data-nav="graph"]').click();await until(()=>document.querySelector('[data-graph-toolbar]'));
        window.__largeCount=8;document.querySelector('[data-action="refresh"]').click();await until(()=>document.querySelectorAll('[role="option"]').length>=8);
        document.querySelector('[data-action="open-settings"]').click();
        await until(()=>document.querySelector('[data-settings-group="maintenance"]'));
        await wait(1200);
        const panel=document.querySelector('.graph-panel'),canvas=panel.querySelector('canvas');
        if(!panel||!canvas||canvas.getBoundingClientRect().width<400)throw new Error('CHECK_CAPTURE_SURFACE');
        return {nodes:document.querySelectorAll('[role="option"]').length,edges:window.__lastGraph.edges.length,settings:document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim(),phase:document.querySelector('.force-graph')?.dataset.labelPhase||'3d'}
      })()`)
      const proof = await win.webContents.executeJavaScript(`({nodes:document.querySelectorAll('[role="option"]').length,edges:window.__lastGraph.edges.length,settings:document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim()})`)
      assert.ok(proof.nodes >= 8 && proof.edges >= 7 && proof.settings === '显示设置', `CHECK_CAPTURE_FIXTURE: ${JSON.stringify(proof)}`)
      const rect = await win.webContents.executeJavaScript(`(()=>{const r=document.querySelector('.graph-panel').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`)
      const image = await win.webContents.capturePage(rect)
      require('node:fs').writeFileSync(join(output, scenario.name), image.resize({ width: 900, quality: 'good' }).toPNG())
      console.log(`captured ${scenario.name}: ${proof.nodes} nodes / ${proof.edges} edges / settings workbench`)
    }
  } finally { win.destroy(); app.quit() }
}).catch(error => { console.error(error.stack || error); app.exit(1) })
