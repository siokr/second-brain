const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9)
const profile = process.argv.find(arg => arg.startsWith('--profile='))?.slice(10)
assert.ok(output && profile, 'CHECK_CAPTURE_TEMP_PATHS')
app.setPath('userData', profile)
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
  const manifest = { timestamp: 0, files: [] }
  const win = new BrowserWindow({ show: false, width: 1200, height: 760, backgroundColor: '#10141d', webPreferences: {
    contextIsolation: false, backgroundThrottling: false,
    partition: `persist:s18-capture-${process.pid}-${Date.now()}`,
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
      const proof = await win.webContents.executeJavaScript(`(()=>{const box=e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),right:Math.round(r.right),bottom:Math.round(r.bottom),width:Math.round(r.width),height:Math.round(r.height)}};const panel=document.querySelector('.graph-panel'),workbench=document.querySelector('[data-graph-workbench]'),toolbar=document.querySelector('[data-graph-toolbar]'),groups=[...document.querySelectorAll('[data-settings-group]')].map(e=>e.dataset.settingsGroup);const controls=['[aria-label="节点外观"]','[aria-label="节点大小"]','[aria-label="画布对比度"]','[data-test="show-parent"]','[data-action="relayout"]'];return {nodes:document.querySelectorAll('.force-graph [role="option"]').length,edges:window.__lastGraph.edges.length,settings:document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim(),theme:localStorage.getItem('second-brain:theme'),panel:box(panel),workbench:box(workbench),toolbar:box(toolbar),groups,keyControlsVisible:controls.every(s=>{const e=document.querySelector(s);return e&&e.offsetParent!==null}),workbenchVisible:Boolean(workbench.offsetParent)}})()`)
      assert.ok(proof.nodes >= 8 && proof.edges >= 7 && proof.settings === '显示设置', `CHECK_CAPTURE_FIXTURE: ${JSON.stringify(proof)}`)
      const rectContained = proof.workbench.x >= proof.panel.x && proof.workbench.y >= proof.panel.y && proof.workbench.right <= proof.panel.right && proof.workbench.bottom <= proof.panel.bottom
      assert.ok(proof.workbenchVisible && proof.workbench.width >= 280 && proof.workbench.width <= 320 && proof.workbench.height >= 400 && proof.toolbar.width >= 700 && rectContained, `CHECK_CAPTURE_WORKBENCH_RECT: ${JSON.stringify(proof)}`)
      assert.deepEqual(proof.groups, ['scope', 'layout', 'nodes', 'edges', 'canvas', 'maintenance'], `CHECK_CAPTURE_SETTINGS_GROUPS: ${JSON.stringify(proof)}`)
      assert.equal(proof.keyControlsVisible, true, `CHECK_CAPTURE_KEY_CONTROLS: ${JSON.stringify(proof)}`)
      assert.equal(proof.theme, scenario.appTheme, `CHECK_CAPTURE_APP_THEME: ${JSON.stringify(proof)}`)
      const image = await win.webContents.capturePage(proof.panel)
      const workbenchImage = image.crop({ x: proof.workbench.x - proof.panel.x, y: proof.workbench.y - proof.panel.y, width: proof.workbench.width, height: proof.workbench.height })
      const variation = regionVariation(workbenchImage)
      assert.ok(variation.colors >= 8 && variation.range >= 20, `CHECK_CAPTURE_WORKBENCH_PIXELS: ${scenario.name} ${JSON.stringify(variation)}`)
      const png = image.resize({ width: 900, quality: 'good' }).toPNG(), path = join(output, scenario.name)
      writeFileSync(path, png)
      const dimensions = image.resize({ width: 900, quality: 'good' }).getSize()
      manifest.files.push({ name: scenario.name, size: png.length, sha256: createHash('sha256').update(png).digest('hex'), width: dimensions.width, height: dimensions.height, layout: { settingsSelected: proof.settings === '显示设置', groups: proof.groups, keyControlsVisible: proof.keyControlsVisible, workbenchWidth: proof.workbench.width, rectContained } })
      console.log(`captured ${scenario.name}: ${proof.nodes} nodes / ${proof.edges} edges / ${proof.workbench.width}px settings workbench / pixels ${variation.colors} colors range ${variation.range}`)
    }
    manifest.timestamp = Date.now()
    writeFileSync(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2))
  } finally { if (!win.isDestroyed()) win.destroy(); app.quit() }
}).catch(error => { console.error(error.stack || error); app.exit(1) })
