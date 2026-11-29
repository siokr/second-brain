module.exports = function createDragHelpers({ wc, js, wait }) {
  const mouse = (type, x, y, extra = {}) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, ...extra })
  const drag = async (from, to, extra = {}) => { await mouse('mousePressed', from.x, from.y, { button: extra.button || 'left', buttons: extra.buttons || 1, clickCount: 1, modifiers: extra.modifiers || 0 }); await mouse('mouseMoved', to.x, to.y, { button: extra.button || 'left', buttons: extra.buttons || 1, modifiers: extra.modifiers || 0 }); await mouse('mouseReleased', to.x, to.y, { button: extra.button || 'left', buttons: 0, clickCount: 1, modifiers: extra.modifiers || 0 }); await wait(140) }
  const click = async (point, count = 1) => { await mouse('mousePressed', point.x, point.y, { button: 'left', buttons: 1, clickCount: count }); await mouse('mouseReleased', point.x, point.y, { button: 'left', buttons: 0, clickCount: count }); await wait(100) }
  const canvasRect = () => js(`(()=>{const r=document.querySelector('[data-test="force-graph-3d"] canvas').getBoundingClientRect();return {x:r.left,y:r.top,width:r.width,height:r.height}})()`)
  const nodePoint = id => js(`(()=>{const e=document.querySelector('[data-graph-node-id="${id}"]');if(!e)return null;const h=e.parentElement.getBoundingClientRect();return {x:h.left+parseFloat(e.style.left),y:h.top+parseFloat(e.style.top)}})()`)
  const prefs = () => js(`JSON.parse(localStorage.getItem('second-brain:graph-ui:v1'))||{camera3d:{yaw:0,pitch:0,distance:180,targetX:0,targetY:0,targetZ:0}}`)
  const button = text => js(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)});if(!b)return false;b.click();return true})()`)
  const choose = async (label, text) => { await js(`document.querySelector('[aria-label="${label}"]').click()`); await wait(40); const found = await js(`(()=>{const option=[...document.querySelectorAll('[role="option"]')].find(x=>x.textContent.includes(${JSON.stringify(text)}));option?.click();return Boolean(option)})()`); await wait(240); return found }
  return { mouse, drag, click, canvasRect, nodePoint, prefs, button, choose }
}
