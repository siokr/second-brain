const { ipcMain } = require('electron')
const { existsSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const controls = process.env.SECOND_BRAIN_EDITOR_TEST_CONTROLS
const hold = join(controls, 'hold-update')
const pending = join(controls, 'update-pending')
const handle = ipcMain.handle.bind(ipcMain)

ipcMain.handle = (channel, listener) => {
  if (channel !== 'data:entries:update') return handle(channel, listener)
  return handle(channel, async (event, ...args) => {
    if (existsSync(hold)) {
      writeFileSync(pending, '')
      while (existsSync(hold)) await delay(25)
    }
    return listener(event, ...args)
  })
}

require('../../out/main/index.js')
