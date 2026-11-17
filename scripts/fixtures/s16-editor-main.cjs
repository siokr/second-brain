const { ipcMain } = require('electron')
const { existsSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const controls = process.env.SECOND_BRAIN_EDITOR_TEST_CONTROLS
const handle = ipcMain.handle.bind(ipcMain)
const controlled = new Map([
  ['data:entries:update', 'update'],
  ['data:entries:remove', 'remove']
])

ipcMain.handle = (channel, listener) => {
  const operation = controlled.get(channel)
  if (!operation) return handle(channel, listener)
  const hold = join(controls, `hold-${operation}`)
  const pending = join(controls, `${operation}-pending`)
  return handle(channel, async (event, ...args) => {
    if (existsSync(hold)) {
      writeFileSync(pending, '')
      while (existsSync(hold)) await delay(25)
    }
    return listener(event, ...args)
  })
}

require('../../out/main/index.js')
