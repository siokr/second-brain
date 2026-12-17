const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const output = process.argv.find((arg) => arg.startsWith('--output='))?.slice(9)
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 900, height: 650, webPreferences: { contextIsolation: false, sandbox: false, preload: join(__dirname, 's23b-role-stats-preload.cjs') } })
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  const wc = win.webContents
  const until = async (source) => {
    const end = Date.now() + 15000
    while (Date.now() < end) {
      if (await wc.executeJavaScript(`Boolean(${source})`)) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const state = await wc.executeJavaScript(`({ palette: document.querySelector('.palette')?.textContent?.slice(0, 100), calls: window.__calls?.slice(0, 12), errors: window.__errors })`)
    throw new Error(`UI wait timeout: ${source}; ${JSON.stringify(state)}`)
  }
  await until(`document.querySelector('[data-test="role-avatar"]')`)
  await wc.executeJavaScript(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`)
  await until(`document.querySelector('.palette .item')?.textContent?.includes('可见 1 条')`)
  const rect = await wc.executeJavaScript(`(() => { const r = document.querySelector('.palette').getBoundingClientRect(); return {x: Math.max(0, Math.floor(r.x - 12)), y: Math.max(0, Math.floor(r.y - 12)), width: Math.ceil(r.width + 24), height: Math.ceil(r.height + 24)} })()`)
  const image = await wc.capturePage(rect)
  writeFileSync(output, image.toJPEG(82))
  win.destroy()
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
