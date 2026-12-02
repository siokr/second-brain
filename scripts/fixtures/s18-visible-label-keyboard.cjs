module.exports = ({ js, until, wait, wc, click, labelPoint, key }) => {
  const inspectorHas = text => js(`document.querySelector('[aria-label="关系详情"]')?.textContent.includes(${JSON.stringify(text)})||false`)
  const positionCalls = start => js(`__calls.slice(${start}).filter(x=>x[0].includes('Position')).map(x=>x[0]).join()`)
  const probeVisibleLabelKeyboard = async nodeId => {
    await click(await labelPoint(nodeId)); await js(`window.__graphInteractionProbe.reset()`)
    await key('Enter'); await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter' }); await wait(80)
    const counts = await js(`window.__graphInteractionProbe.snapshot()`), opened = await js(`document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page'`)
    await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-graph-node-id="${nodeId}"]')`); await wait(250)
    return { keyboardLabelCounts: counts, keyboardLabelOpened: opened }
  }
  return { inspectorHas, positionCalls, probeVisibleLabelKeyboard }
}
