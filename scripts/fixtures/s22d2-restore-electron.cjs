const { dialog } = require('electron')
const { readFileSync } = require('node:fs')

dialog.showOpenDialog = async (options) => ({
  canceled: false,
  filePaths: [options.properties.includes('openFile') ? readFileSync(process.env.S22D2_SELECTION_FILE, 'utf8').trim() : process.env.S22D2_TARGETS]
})

require('../../out/main/index.js')
