module.exports = ({ js, until, wait }) => {
  const inspectorHas = text => js(`document.querySelector('[aria-label="关系详情"]')?.textContent.includes(${JSON.stringify(text)})||false`)
  const positionCalls = start => js(`__calls.slice(${start}).filter(x=>x[0].includes('Position')).map(x=>x[0]).join()`)
  const probeVisibleLabelKeyboard = async nodeId => {
    const opened = await js(`(async()=>{const label=document.querySelector('[data-graph-node-id="${nodeId}"]');label?.focus();label?.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key:'Enter'}));await new Promise(resolve=>setTimeout(resolve,80));return document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page'})()`)
    await js(`document.querySelector('[data-nav="graph"]').click()`)
    await until(`document.querySelector('[data-test="force-graph-3d"]')`)
    await wait(250)
    return opened
  }
  return { inspectorHas, positionCalls, probeVisibleLabelKeyboard }
}
