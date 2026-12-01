const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9)
const scenarios = [
  { name: 's18-graph-workbench-paper.png', appTheme: 'paper', appearance: 'paper', contrast: 'balanced', rendererPreference: '2d' },
  { name: 's18-graph-constellation-dark.png', appTheme: 'neutral-dark', appearance: 'dark', contrast: 'balanced', rendererPreference: '2d' },
  { name: 's18-graph-high-contrast.png', appTheme: 'neutral-dark', appearance: 'dark', contrast: 'high', rendererPreference: '2d' }
]

function regionVariation(image) {
  const pixels = image.toBitmap(), colors = new Set()
  let min = 255, max = 0
  for (let index = 0; index < pixels.length; index += 64) {
    const blue = pixels[index], green = pixels[index + 1], red = pixels[index + 2]
    const luminance = Math.round((red + green + blue) / 3)
    min = Math.min(min, luminance); max = Math.max(max, luminance)
    colors.add(`${red},${green},${blue}`)
  }
  return { colors: colors.size, range: max - min }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, backgroundColor: '#10141d', webPreferences: {
    contextIsolation: false, backgroundThrottling: false,
    preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: ['--performance-fixture']
  } })
  try {
    for (const scenario of scenarios) {
      await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
      await win.webContents.executeJavaScript(`(()=>{localStorage.setItem('second-brain:theme',${JSON.stringify(scenario.appTheme)});localStorage.setItem('second-brain:graph-ui:v1',JSON.stringify(${JSON.stringify({ mode: 'force', nodeStyle: 'constellation', nodeSize: 'compact', workbenchTab: 'settings', appearance: scenario.appearance, contrast: scenario.contrast, rendererPreference: scenario.rendererPreference })}));return true})()`)
      await win.reload()
      win.show(); win.focus()
      await win.webContents.executeJavaScript(`(async()=>{
        const wait=ms=>new Promise(r=>setTimeout(r,ms));const until=async(fn,t=15000)=>{const end=performance.now()+t;while(performance.now()<end){const v=fn();if(v)return v;await wait(30)}throw new Error('CHECK_CAPTURE_READY')}
        document.querySelector('[data-nav="graph"]').click();await until(()=>document.querySelector('[data-graph-toolbar]'));
        window.__largeCount=8;document.querySelector('[data-action="refresh"]').click();await until(()=>document.querySelectorAll('[role="option"]').length>=8);
        document.querySelector('[data-action="open-settings"]').click();
        await until(()=>document.querySelector('[data-settings-group="maintenance"]'));
        await wait(1200);
        const panel=document.querySelector('.graph-panel'),canvas=panel.querySelector('canvas');
        if(!panel||!canvas||canvas.getBoundingClientRect().width<400)throw new Error('CHECK_CAPTURE_SURFACE');
        return {nodes:document.querySelectorAll('[role="option"]').length,edges:window.__lastGraph.edges.length,settings:document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim(),phase:document.querySelector('.force-graph')?.dataset.labelPhase||'3d'}
      })()`)
      const proof = await win.webContents.executeJavaScript(`(()=>{const box=e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}};const panel=document.querySelector('.graph-panel'),workbench=document.querySelector('[data-graph-workbench]'),toolbar=document.querySelector('[data-graph-toolbar]');return {nodes:document.querySelectorAll('.force-graph [role="option"]').length,edges:window.__lastGraph.edges.length,settings:document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim(),theme:localStorage.getItem('second-brain:theme'),panel:box(panel),workbench:box(workbench),toolbar:box(toolbar),workbenchVisible:Boolean(workbench.offsetParent)}})()`)
      assert.ok(proof.nodes >= 8 && proof.edges >= 7 && proof.settings === '显示设置', `CHECK_CAPTURE_FIXTURE: ${JSON.stringify(proof)}`)
      assert.ok(proof.workbenchVisible && proof.workbench.width >= 200 && proof.workbench.height >= 400 && proof.toolbar.width >= 700, `CHECK_CAPTURE_WORKBENCH_RECT: ${JSON.stringify(proof)}`)
      assert.equal(proof.theme, scenario.appTheme, `CHECK_CAPTURE_APP_THEME: ${JSON.stringify(proof)}`)
      const image = await win.webContents.capturePage(proof.panel)
      const workbenchImage = image.crop({ x: proof.workbench.x - proof.panel.x, y: proof.workbench.y - proof.panel.y, width: proof.workbench.width, height: proof.workbench.height })
      const variation = regionVariation(workbenchImage)
      assert.ok(variation.colors >= 8 && variation.range >= 20, `CHECK_CAPTURE_WORKBENCH_PIXELS: ${scenario.name} ${JSON.stringify(variation)}`)
      require('node:fs').writeFileSync(join(output, scenario.name), image.resize({ width: 900, quality: 'good' }).toPNG())
      console.log(`captured ${scenario.name}: ${proof.nodes} nodes / ${proof.edges} edges / ${proof.workbench.width}px settings workbench / pixels ${variation.colors} colors range ${variation.range}`)
    }
  } finally { win.destroy(); app.quit() }
}).catch(error => { console.error(error.stack || error); app.exit(1) })
