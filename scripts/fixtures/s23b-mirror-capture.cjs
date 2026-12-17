const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const output = process.argv.find((arg) => arg.startsWith('--output='))?.slice(9)
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1000, height: 760, webPreferences: { contextIsolation: false, sandbox: false, preload: join(__dirname, 's23b-mirror-preload.cjs') } })
  await win.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  const wc = win.webContents
  const until = async (source) => {
    const end = Date.now() + 15000
    while (Date.now() < end) {
      if (await wc.executeJavaScript(`Boolean(${source})`)) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const state = await wc.executeJavaScript(`({ sheets: document.querySelectorAll('[data-test="settings-sheet"]').length, errors: window.__errors })`)
    throw new Error(`UI wait timeout: ${source}; ${JSON.stringify(state)}`)
  }
  await until(`document.querySelector('button[title="设置"]')`)
  await wc.executeJavaScript(`document.querySelector('button[title="设置"]').click()`)
  await until(`document.querySelector('[data-test="settings-sheet"]')`)
  await wc.executeJavaScript(`document.querySelector('[data-test="cat-data"]')?.click()`)
  await until(`document.body.textContent.includes('可见 2 条 / 3 个文件')`)
  const box = await wc.executeJavaScript(`(() => {
    const sheet = document.querySelector('[data-test="settings-sheet"]')
    const note = [...sheet.querySelectorAll('.note')].find((el) => el.textContent.includes('上次同步'))
    const r = note.getBoundingClientRect()
    return { x: Math.max(0, Math.floor(r.x - 16)), y: Math.max(0, Math.floor(r.y - 150)), width: Math.ceil(r.width + 32), height: Math.ceil(r.height + 190) }
  })()`)
  const image = await wc.capturePage(box)
  writeFileSync(output, image.toJPEG(84))
  const text = await wc.executeJavaScript(`document.querySelector('[data-test="settings-sheet"]').innerText`)
  console.log(text.split('\n').filter((line) => /可见|上次同步|只读镜像|占位/.test(line)).join('\n'))
  win.destroy()
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
