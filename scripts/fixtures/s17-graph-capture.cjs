const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const scratch = mkdtempSync(join(tmpdir(), 's17-graph-capture-')), wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.setPath('userData', join(scratch, 'user-data')); app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1100, height: 700, webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs'), additionalArguments: ['--renderer=3d', '--performance-fixture'] } })
  let montage
  try {
  const js = async source => { try { return await win.webContents.executeJavaScript(source) } catch (error) { throw new Error(`${source}\n${error?.message || error}`) } }, out = join(__dirname, '..', '..', 'docs', 'assets')
  const until = async source => { for (let i = 0; i < 200; i++) { if (await js(`Boolean(${source})`)) return; await wait(25) } throw new Error(`capture timeout: ${source}`) }
  const selectBranch = async () => { await until(`(()=>{const node=document.querySelector('[data-graph-node-id="branch:b1"]');if(!node)return false;node.dispatchEvent(new MouseEvent('click',{bubbles:true}));return true})()`); await until(`document.querySelector('[aria-label="关系详情"]')?.textContent.includes('分支甲')`) }
  const selectFixture = async () => { await until(`(()=>{const node=document.querySelector('[data-graph-node-id="branch:fixture-4"]');if(!node)return false;node.dispatchEvent(new MouseEvent('click',{bubbles:true}));return true})()`); await until(`document.querySelector('[aria-label="关系详情"]')?.textContent.includes('性能夹具节点 4')`) }
  const settleUi = async () => { await until(`!document.querySelector('[data-popover]')`); await js(`scrollTo(0,0)`); win.show(); win.focus(); win.webContents.invalidate(); await wait(120) }
  const capture = async name => { const image = await win.webContents.capturePage(); writeFileSync(join(out, name), image.resize({ width: 850, quality: 'good' }).toPNG()) }
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html')); await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"] canvas')`); await selectBranch()
  await js(`(()=>{const k='second-brain:graph-ui:v1',v=JSON.parse(localStorage.getItem(k)||'{}');v.appearance='paper';localStorage.setItem(k,JSON.stringify(v));location.reload();return true})()`); await wait(700); await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"] canvas')`); await selectBranch()
  let proof = await js(`({webgl:Boolean(document.querySelector('[data-test="force-graph-3d"] canvas').getContext('webgl2')||document.querySelector('[data-test="force-graph-3d"] canvas').getContext('webgl')),appearance:JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).appearance,inspector:document.querySelector('[aria-label="关系详情"]')?.textContent.includes('分支甲')})`)
  const rect = await js(`(()=>{const r=document.querySelector('[data-test="force-graph-3d"] canvas').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`), pixels = (await win.webContents.capturePage(rect)).toBitmap(), paperPixel = [...pixels.slice(0, 4)]; let changed = 0; for (let i=4;i<pixels.length;i+=4) if (pixels[i]!==pixels[0]||pixels[i+1]!==pixels[1]||pixels[i+2]!==pixels[2]) changed++
  assert.ok(proof.webgl && proof.appearance === 'paper' && proof.inspector && changed > 64); await capture('s17-graph-force-paper.png')
  await js(`(()=>{const b=document.querySelector('[aria-label="画布底色"]');b.click();return true})()`); await wait(50); await js(`(()=>{[...document.querySelectorAll('[data-popover] [role="option"]')].find(x=>x.textContent.includes('深色')).click();return true})()`); await settleUi()
  proof = await js(`({appearance:JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')).appearance,inspector:document.querySelector('[aria-label="关系详情"]')?.textContent.includes('分支甲')})`); const darkPixels = (await win.webContents.capturePage(rect)).toBitmap(), darkPixel = [...darkPixels.slice(0, 4)]; assert.ok(proof.appearance === 'dark' && proof.inspector && darkPixel.some((value,index)=>value!==paperPixel[index])); await capture('s17-graph-force-dark.png')
  const shots = []
  const modes = { '纵向树': 'tree-vertical', '横向树': 'tree-horizontal', '径向树': 'radial', '思维导图': 'mind-map' }
  for (const label of ['纵向树', '横向树', '径向树', '思维导图']) {
    await js(`(()=>{const k='second-brain:graph-ui:v1',v=JSON.parse(localStorage.getItem(k)||'{}');v.mode=${JSON.stringify(modes[label])};localStorage.setItem(k,JSON.stringify(v));location.reload();return true})()`); await wait(500); await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="structure-graph"] svg')`); await js(`window.__largeCount=15;[...document.querySelectorAll('button')].find(item=>item.textContent.trim()==='刷新').click()`); await until(`document.querySelectorAll('[data-test="structure-graph"] [role="option"]').length===15`); await selectFixture(); await settleUi()
    const structure = await js(`({nodes:document.querySelectorAll('[data-test="structure-graph"] .node').length,edges:document.querySelectorAll('[data-test="structure-graph"] .edge').length,force:Boolean(document.querySelector('[data-test="force-graph-3d"],.force-graph')),cards:Boolean(document.querySelector('[data-test="structure-graph"] foreignObject,[data-test="structure-graph"] rect.card')),inspector:document.querySelector('[aria-label="关系详情"]')?.textContent||''})`); assert.ok(structure.nodes === 15 && structure.edges === 21 && !structure.force && !structure.cards && structure.inspector.includes('性能夹具节点 4') && !structure.inspector.includes('选择节点'))
    const workspace = await js(`(()=>{const r=document.querySelector('.graph-panel .workspace').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`)
    shots.push({ label, data: (await win.webContents.capturePage(workspace)).resize({ width: 500, quality: 'good' }).toDataURL() })
  }
  montage = new BrowserWindow({ show: false, width: 1000, height: 680, webPreferences: { sandbox: true } }); const cells = shots.map(s => `<figure><figcaption>${s.label}</figcaption><img src="${s.data}"></figure>`).join('')
  await montage.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<style>*{box-sizing:border-box}html,body{overflow:hidden}body{margin:0;background:#111318;color:#fff;font:18px sans-serif;display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:8px}figure{margin:0;min-width:0}figcaption{height:28px}img{width:100%;height:290px;object-fit:cover;object-position:center;border:1px solid #59606b}</style>${cells}`)}`); await wait(150)
  writeFileSync(join(out, 's17-graph-structures.png'), (await montage.webContents.capturePage()).resize({ width: 800, quality: 'good' }).toPNG())
  } finally {
    if (montage && !montage.isDestroyed()) montage.destroy()
    if (!win.isDestroyed()) win.destroy()
    app.quit()
  }
}).catch(error => { console.error(error?.stack || error); app.exit(1) })
app.on('will-quit', () => { try { rmSync(scratch, { recursive: true, force: true }) } catch {} })
