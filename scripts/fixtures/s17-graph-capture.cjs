const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')

const scratch = mkdtempSync(join(tmpdir(), 's17-graph-capture-'))
app.setPath('userData', join(scratch, 'user-data'))
app.commandLine.appendSwitch('force-device-scale-factor', '1')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1000, height: 640, webPreferences: { contextIsolation: false, backgroundThrottling: false, preload: join(__dirname, 's17-graph-ui-preload.cjs') } })
  try {
    await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html')); await wait(350)
    const js = async source => { try { return await win.webContents.executeJavaScript(source) } catch (error) { throw new Error(`${source}\n${error?.message || error}`) } }
    const until = async source => { for (let i = 0; i < 100; i += 1) { if (await js(`Boolean(${source})`)) return; await wait(50) } throw new Error(`capture timeout: ${source}`) }
    await js(`document.querySelector('[data-nav="graph"]').click()`); await wait(1200)
    const capture = async name => {
      const image = await win.webContents.capturePage()
      const resized = image.resize({ width: 900, quality: 'good' })
      writeFileSync(join(__dirname, '..', '..', 'docs', 'assets', name), resized.toPNG())
    }
    await until(`document.querySelector('[data-graph-node-id="branch:b1"]')`)
    await js(`(()=>{document.querySelector('[data-graph-node-id="branch:b1"]').click();return true})()`); await until(`document.querySelector('[aria-label="关系详情"]')?.textContent.includes('分支甲')`)
    await js(`(()=>{const key='second-brain:graph-ui:v1',value=JSON.parse(localStorage.getItem(key)||'{}');value.appearance='paper';localStorage.setItem(key,JSON.stringify(value));location.reload();return true})()`); await wait(800)
    await js(`(()=>{document.querySelector('[data-nav="graph"]').click();return true})()`); await until(`document.querySelector('[data-graph-node-id="branch:b1"]')`)
    await js(`(()=>{document.querySelector('[data-graph-node-id="branch:b1"]').click();return true})()`); await wait(180)
    await capture('s17-graph-force-paper.png')
    await js(`(()=>{const b=document.querySelector('[aria-label="画布底色"]');b.click();return true})()`); await wait(80)
    await js(`(()=>{[...document.querySelectorAll('[role="option"]')].find(x=>x.textContent.includes('深色')).click();return true})()`); await wait(250)
    await capture('s17-graph-force-dark.png')
    await js(`(()=>{const b=document.querySelector('[aria-label="图布局"]'),key=k=>b.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true}));key('ArrowDown');key('ArrowDown');key('ArrowDown');key('ArrowDown');key('Enter');return true})()`); await wait(350)
    await capture('s17-graph-structures.png')
  } finally {
    win.destroy(); app.quit()
  }
}).catch(error => { console.error(error?.stack || error); app.exit(1) })
app.on('will-quit', () => { try { rmSync(scratch, { recursive: true, force: true }) } catch {} })
