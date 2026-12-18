'use strict'
/*
 * S25B 导出入口验收：起真应用（out/main/index.js），只把「另存为」对话框换成固定路径，
 * 完整走一遍「导出面板选手机只读 → 明文二次确认 → 主进程写 HTML → 回填提示」。
 * 扩展名跟随 filters（html），避免写错后缀。
 */
const { dialog } = require('electron')
const { join } = require('node:path')

let sequence = 0
dialog.showSaveDialog = async (_parent, options) => {
  const extension = options?.filters?.[0]?.extensions?.[0] ?? 'html'
  return { canceled: false, filePath: join(process.env.S25B_SAVE_DIR, `export-${(sequence += 1)}.${extension}`) }
}

require('../../out/main/index.js')
