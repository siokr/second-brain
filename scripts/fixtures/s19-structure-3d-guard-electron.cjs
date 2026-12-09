const { app, BrowserWindow } = require('electron')
const { dirname, join } = require('node:path')
const { mkdirSync, writeFileSync } = require('node:fs')

const resultFile = process.argv.find(arg => arg.startsWith('--result-file='))?.slice(14)
const screenshotFile = process.argv.find(arg => arg.startsWith('--screenshot-file='))?.slice(18)
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
app.commandLine.appendSwitch('force-device-scale-factor', '1')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 760,
    webPreferences: {
      contextIsolation: false,
      backgroundThrottling: false,
      preload: join(__dirname, 's17-graph-ui-preload.cjs')
    }
  })
  const wc = win.webContents
  await wc.loadFile(join(__dirname, '..', '..', 'out', 'renderer', 'index.html'))
  win.show(); win.focus()
  const js = source => wc.executeJavaScript(source)
  const result = await js(`(async()=>{
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
    const until=async(source,timeout=12000)=>{const end=performance.now()+timeout;while(performance.now()<end){const value=source();if(value)return value;await wait(40)}throw new Error('timeout')}
    const trigger=label=>document.querySelector('[role="combobox"][aria-label="'+label+'"]')
    const choose=async(label,text)=>{
      const button=await until(()=>trigger(label));button.scrollIntoView({block:'center'});button.click();await wait(60)
      const option=[...document.querySelectorAll('[data-popover] [role="option"]')].find(item=>item.querySelector('.label')?.textContent.trim()===text)
      if(!option)throw new Error('missing '+label+' option '+text)
      const evidence={disabled:option.disabled,ariaDisabled:option.getAttribute('aria-disabled'),hint:option.querySelector('.hint')?.textContent.trim()||''}
      option.click();await wait(100);return evidence
    }
    document.querySelector('[data-nav="graph"]').click()
    await until(()=>document.querySelector('[data-test="force-graph-3d"] canvas')?.getContext('webgl2'))
    document.querySelector('[data-action="open-settings"]').click();await wait(80)
    await choose('渲染器','3D')
    const modes=[['纵向树','tree-vertical'],['横向树','tree-horizontal'],['径向树','radial'],['思维导图','mind-map']]
    const results=[]
    for(const [label,value] of modes){
      await choose('图布局',label)
      await until(()=>document.querySelector('[data-test="structure-graph"]'))
      const stored=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')||'{}')
      const rendererText=trigger('渲染器').textContent.trim()
      trigger('渲染器').click();await wait(60)
      const option=[...document.querySelectorAll('[data-popover] [role="option"]')].find(item=>item.querySelector('.label')?.textContent.trim()==='3D')
      const before=trigger('渲染器').textContent.trim();option.click();await wait(50)
      const disabled={disabled:option.disabled,ariaDisabled:option.getAttribute('aria-disabled'),hint:option.querySelector('.hint')?.textContent.trim()||'',inert:trigger('渲染器').textContent.trim()===before}
      if(document.querySelector('[data-popover]'))trigger('渲染器').click()
      results.push({label,value,structure:Boolean(document.querySelector('[data-test="structure-graph"]')),rendererText,storedMode:stored.mode,storedRenderer:stored.rendererPreference,disabled})
      await choose('图布局','力导向')
      await until(()=>document.querySelector('[data-test="force-graph-3d"]'))
      const forceStored=JSON.parse(localStorage.getItem('second-brain:graph-ui:v1')||'{}')
      results.at(-1).forceReturn={rendererText:trigger('渲染器').textContent.trim(),storedMode:forceStored.mode,storedRenderer:forceStored.rendererPreference,real3d:Boolean(document.querySelector('[data-test="force-graph-3d"]'))}
      await choose('渲染器','3D')
    }
    await choose('图布局','纵向树')
    trigger('渲染器').click();await wait(100)
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    return {results,final:{layout:trigger('图布局').textContent.trim(),renderer:trigger('渲染器').textContent.trim(),structure:Boolean(document.querySelector('[data-test="structure-graph"]')),popover:Boolean(document.querySelector('[data-popover]'))},errors:window.__errors}
  })()`)
  if (screenshotFile) {
    mkdirSync(dirname(screenshotFile), { recursive: true })
    writeFileSync(screenshotFile, (await wc.capturePage()).toPNG())
  }
  writeFileSync(resultFile, JSON.stringify(result))
  win.destroy(); app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
