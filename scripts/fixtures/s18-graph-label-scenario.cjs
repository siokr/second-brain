module.exports = async function runLabelScenario({ js, wait, until, mouse, click, drag, nodePoint, labelPoint, prefs, inspectorHas, farRect }) {
  async function visibleLabelPoint(id) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const point = await labelPoint(id)
      if (point) return point
      await wait(100)
    }
    throw new Error(`图谱标签未出现：${id}`)
  }
  await mouse('mouseWheel',farRect.x+farRect.width/2,farRect.y+farRect.height/2,{deltaX:0,deltaY:1800})
  await until(`document.querySelector('[data-graph-node-id="branch:b1"]')`); await wait(180)
  const before=await nodePoint('branch:b1'),hit=await visibleLabelPoint('branch:b1'),camera=(await prefs()).camera3d
  await js(`window.__graphInteractionProbe.reset()`); await click(hit)
  const labelSingleSelectCount=await js(`window.__graphInteractionProbe.snapshot().Select`),labelPointerSelected=hit.path!=='none'&&await inspectorHas('分支甲')
  await js(`window.__graphInteractionProbe.reset()`); await drag(hit,{x:hit.x+36,y:hit.y+24})
  const after=await nodePoint('branch:b1'),labelDragSelectCount=await js(`window.__graphInteractionProbe.snapshot().Select`),labelPointerDragged=Math.hypot(after.x-before.x,after.y-before.y)>8&&JSON.stringify((await prefs()).camera3d)===JSON.stringify(camera)
  const cancelStart=await nodePoint('role:r1'),cancelLabel=await visibleLabelPoint('role:r1'),cancelCamera=(await prefs()).camera3d,cancelWrites=await js(`window.__calls.filter(x=>x[0]==='graphSavePosition').length`)
  await mouse('mousePressed',cancelLabel.x,cancelLabel.y,{button:'left',buttons:1,clickCount:1}); await mouse('mouseMoved',cancelLabel.x+50,cancelLabel.y+30,{button:'left',buttons:1}); await js(`window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,clientX:${cancelLabel.x+50},clientY:${cancelLabel.y+30}}))`); await mouse('mouseReleased',cancelLabel.x+50,cancelLabel.y+30,{button:'left',buttons:0,clickCount:1}); await wait(180)
  const cancelAfter=await nodePoint('role:r1'),cancelHandled=await js(`document.querySelector('[data-test="force-graph-3d"]')?.dataset.pointerCancelled==='true'`),cancelDelta=Math.hypot(cancelAfter.x-cancelStart.x,cancelAfter.y-cancelStart.y),cancelCameraSame=JSON.stringify((await prefs()).camera3d)===JSON.stringify(cancelCamera),cancelWritesSame=await js(`window.__calls.filter(x=>x[0]==='graphSavePosition').length===${cancelWrites}`),cancelRolledBack=cancelHandled&&cancelDelta<3&&cancelCameraSame&&cancelWritesSame
  const rotateCamera=(await prefs()).camera3d; await mouse('mousePressed',farRect.x+4,farRect.y+4,{button:'left',buttons:1,clickCount:1}); await mouse('mouseMoved',farRect.x+70,farRect.y+40,{button:'left',buttons:1}); await js(`window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,clientX:${farRect.x+70},clientY:${farRect.y+40}}))`); await mouse('mouseReleased',farRect.x+70,farRect.y+40,{button:'left',buttons:0,clickCount:1}); await wait(100)
  const cameraCancelRolledBack=JSON.stringify((await prefs()).camera3d)===JSON.stringify(rotateCamera)
  await js(`window.__graphInteractionProbe.reset()`); await click(await visibleLabelPoint('branch:b1'),2)
  const labelDoubleSelectCount=await js(`window.__graphInteractionProbe.snapshot().Select`),labelDoubleOpenCount=await js(`window.__graphInteractionProbe.snapshot().Open`),doubleOpened=Boolean(await until(`document.querySelector('[data-nav="memory"]')?.getAttribute('aria-current')==='page'`))
  await js(`document.querySelector('[data-nav="graph"]').click()`); await until(`document.querySelector('[data-test="force-graph-3d"]')`); await until(`window.__graphRaf.size===0`,7000)
  return {labelSingleSelectCount,labelPointerSelected,labelDragSelectCount,labelPointerDragged,cancelHandled,cancelDelta,cancelCameraSame,cancelWritesSame,cancelRolledBack,cameraCancelRolledBack,labelDoubleSelectCount,labelDoubleOpenCount,doubleOpened}
}
