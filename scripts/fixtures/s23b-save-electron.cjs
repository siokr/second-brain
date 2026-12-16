const { dialog } = require('electron')
const { join } = require('node:path')

/* 真实 Electron 起真应用，只把「另存为」对话框换成固定路径，
 * 这样界面验收能完整走一遍「点导出 → 主进程写盘 → 回填提示」的真实链路。
 * 扩展名跟随 filters，避免两种格式写出同名文件。 */
let sequence = 0
dialog.showSaveDialog = async (_parent, options) => {
  const extension = options?.filters?.[0]?.extensions?.[0] ?? 'md'
  return { canceled: false, filePath: join(process.env.S23B_SAVE_DIR, `export-${(sequence += 1)}.${extension}`) }
}

require('../../out/main/index.js')
