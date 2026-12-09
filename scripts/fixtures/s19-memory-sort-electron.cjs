const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')

const resultFile = process.argv.find(arg => arg.startsWith('--result-file='))?.slice('--result-file='.length)
const screenshotFile = process.argv.find(arg => arg.startsWith('--screenshot-file='))?.slice('--screenshot-file='.length)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.commandLine.appendSwitch('force-device-scale-factor', '1')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 980,
    height: 620,
    webPreferences: {
      contextIsolation: false,
      backgroundThrottling: false,
      preload: join(__dirname, 's17-graph-ui-preload.cjs')
    }
  })
  const wc = win.webContents
  await wc.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  wc.debugger.attach('1.3')
  const js = source => wc.executeJavaScript(source)
  const until = async (source, timeout = 10000) => {
    const end = Date.now() + timeout
    while (Date.now() < end) { if (await js(`Boolean(${source})`)) return true; await wait(40) }
    return false
  }
  const press = async value => {
    const keys = { ArrowDown: ['ArrowDown', 40], Enter: ['Enter', 13], ' ': [' ', 32] }, [keyValue, virtualKeyCode] = keys[value]
    const code = value === ' ' ? 'Space' : value
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: keyValue, code, windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode })
    if (value === 'Enter') await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'char', key: keyValue, code, text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode })
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: keyValue, code, windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode })
    await wait(80)
  }
  const snapshot = () => js(`(() => {
    const row=document.querySelector('.crumbs'), keyWrap=document.querySelector('[data-test="memory-sort-key"]'), trigger=keyWrap?.querySelector('.trigger'), direction=document.querySelector('[data-test="memory-sort-direction"]')
    const box = element => { const rect=element.getBoundingClientRect(), style=getComputedStyle(element); return {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width,height:rect.height,paddingLeft:parseFloat(style.paddingLeft),paddingRight:parseFloat(style.paddingRight),borderRadius:style.borderRadius,overflowX:style.overflowX} }
    const textFits = element => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight
    return { row:box(row), key:box(trigger), direction:box(direction), keyText:trigger.textContent.trim(), directionText:direction.textContent.trim(), keyFits:textFits(trigger), directionFits:textFits(direction), contained:trigger.getBoundingClientRect().left>=row.getBoundingClientRect().left&&direction.getBoundingClientRect().right<=row.getBoundingClientRect().right, active:document.activeElement===trigger||document.activeElement===direction, expanded:trigger.getAttribute('aria-expanded'), pressed:direction.getAttribute('aria-pressed') }
  })()`)

  if (!await until(`document.querySelector('[data-test="memory-sort-key"] .trigger')`)) throw new Error('memory sort controls unavailable')
  const wide = await snapshot()
  await js(`document.querySelector('[data-test="memory-sort-key"] .trigger').focus()`)
  await press('ArrowDown')
  await press('ArrowDown')
  await press('Enter')
  const keyboardKey = await js(`document.querySelector('[data-test="memory-sort-key"] .trigger').textContent.trim()`)
  await js(`document.querySelector('[data-test="memory-sort-direction"]').focus()`)
  const directionBefore = await js(`document.querySelector('[data-test="memory-sort-direction"]').getAttribute('aria-pressed')`)
  await press('Enter')
  const keyboardDirection = await js(`(()=>{const button=document.querySelector('[data-test="memory-sort-direction"]');return {text:button.textContent.trim().split(' ').join(''),before:${JSON.stringify('PLACEHOLDER')},pressed:button.getAttribute('aria-pressed'),focused:document.activeElement===button,outline:getComputedStyle(button).outlineStyle}})()`)
  keyboardDirection.before = directionBefore

  await win.setSize(700, 500)
  await wait(200)
  const narrow = await snapshot()
  if (screenshotFile) {
    mkdirSync(dirname(screenshotFile), { recursive: true })
    writeFileSync(screenshotFile, (await wc.capturePage()).toPNG())
  }
  writeFileSync(resultFile, JSON.stringify({ wide, narrow, keyboardKey, keyboardDirection, errors: await js(`window.__errors`) }))
  win.destroy()
  process.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
