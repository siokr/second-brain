const { app, BrowserWindow } = require('electron')
const { dirname, join } = require('node:path')
const { mkdirSync, writeFileSync } = require('node:fs')

const resultFile = process.argv.find(arg => arg.startsWith('--result-file='))?.slice(14)
const screenshotFile = process.argv.find(arg => arg.startsWith('--screenshot-file='))?.slice(18)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.commandLine.appendSwitch('force-device-scale-factor', '1')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 900, height: 320,
    webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs') }
  })
  const wc = win.webContents
  await wc.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  win.show(); win.focus(); wc.debugger.attach('1.3')
  const js = source => wc.executeJavaScript(source)
  const until = async (source, timeout = 12000) => {
    const end = Date.now() + timeout
    while (Date.now() < end) { if (await js(`Boolean(${source})`)) return; await wait(40) }
    throw new Error(`timeout: ${source}`)
  }
  await js(`document.querySelector('[data-nav="graph"]').click()`)
  await until(`document.querySelector('[data-test="force-graph-3d"] canvas')?.getContext('webgl2')`)
  await js(`document.querySelector('[data-action="open-settings"]').click()`)
  await until(`document.querySelector('[data-settings-group="maintenance"]')`)
  await js(`document.querySelector('[data-settings-group="maintenance"]').scrollIntoView({block:'center'})`)
  await wait(120)
  const rect = await js(`(()=>{const r=document.querySelector('[data-action="relayout"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y })
  await wait(80)
  const result = await js(`(()=>{
    const box=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}
    const style=e=>{const s=getComputedStyle(e);return{display:s.display,flexDirection:s.flexDirection,gap:parseFloat(s.gap),borderStyle:s.borderStyle,borderWidth:parseFloat(s.borderWidth),borderColor:s.borderColor,color:s.color,background:s.backgroundColor,outlineStyle:s.outlineStyle,outlineWidth:parseFloat(s.outlineWidth),opacity:parseFloat(s.opacity),textAlign:s.textAlign}}
    const group=document.querySelector('[data-settings-group="maintenance"]'),relayout=group.querySelector('[data-action="relayout"]'),clear=group.querySelector('[data-action="clear-positions"]')
    const groupBox=box(group),relayoutBox=box(relayout),clearBox=box(clear)
    const normal={group:style(group),relayout:style(relayout),clear:style(clear)}
    const contained=[relayoutBox,clearBox].every(r=>r.x>=groupBox.x&&r.right<=groupBox.right&&r.y>=groupBox.y&&r.bottom<=groupBox.bottom)
    const textFits=[relayout,clear].every(button=>button.scrollWidth<=button.clientWidth&&button.scrollHeight<=button.clientHeight)
    return{viewport:{width:innerWidth,height:innerHeight},groupBox,relayoutBox,clearBox,normal,contained,textFits,vertical:clearBox.y>=relayoutBox.bottom,hovered:relayout.matches(':hover'),labels:[relayout.textContent.trim(),clear.textContent.trim()],errors:window.__errors}
  })()`)
  await js(`document.querySelector('[data-action="clear-positions"]').focus()`); await wait(50)
  result.focus = await js(`(()=>{const e=document.querySelector('[data-action="clear-positions"]'),s=getComputedStyle(e);return{active:document.activeElement===e,outlineStyle:s.outlineStyle,outlineWidth:parseFloat(s.outlineWidth),boxShadow:s.boxShadow}})()`)
  if (screenshotFile) { mkdirSync(dirname(screenshotFile), { recursive: true }); writeFileSync(screenshotFile, (await wc.capturePage()).toPNG()) }
  writeFileSync(resultFile, JSON.stringify(result)); win.destroy(); app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
