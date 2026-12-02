const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const bounded = (promise, timeout, check) => Promise.race([promise, wait(timeout).then(() => { throw new Error(`${check}: timed out after ${timeout}ms`) })])

async function closeWindow(win) {
  if (win.webContents && !win.webContents.isDestroyed() && win.webContents.debugger.isAttached()) win.webContents.debugger.detach()
  if (win.isDestroyed()) return
  const destroyed = new Promise(resolve => win.once('closed', resolve))
  win.close()
  try { await bounded(destroyed, 5000, 'CHECK_WINDOW_CLOSED') }
  catch (error) {
    if (!win.isDestroyed()) win.destroy()
    await bounded(destroyed, 5000, 'CHECK_WINDOW_DESTROYED')
    throw error
  }
}

module.exports = { bounded, closeWindow, wait }
