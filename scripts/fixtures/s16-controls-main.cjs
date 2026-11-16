const { ipcMain } = require('electron')
const { appendFileSync } = require('node:fs')
const { join } = require('node:path')

const trace = join(process.env.SECOND_BRAIN_USER_DATA, 'branch-ipc.log')
const watched = new Set(['data:branches:impact', 'data:branches:remove'])
const handle = ipcMain.handle.bind(ipcMain)

// Record calls at the IPC boundary, then let the real handlers run normally.
ipcMain.handle = (channel, listener) => {
  if (!watched.has(channel)) return handle(channel, listener)
  return handle(channel, (event, ...args) => {
    appendFileSync(trace, `${channel}\n`)
    return listener(event, ...args)
  })
}

require('../../out/main/index.js')
