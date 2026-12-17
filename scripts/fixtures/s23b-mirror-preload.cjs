require('./s17-graph-ui-preload.cjs')
const base = window.bridge
/* 设置面板「数据」分类的实拍：只读镜像的同步计数按 S23B 第六片的新口径给值。
 * 数字刻意取成「可见 2 条 / 3 个文件 + 有占位」，好让截图里同时看到三个字段。 */
window.bridge = new Proxy(base, {
  get(target, key) {
    if (key === 'mirrorStatus') {
      return async () => ({
        root: 'D:\\演示\\记忆库-只读镜像',
        lastSyncAt: Date.UTC(2026, 11, 17, 8, 32, 5),
        result: {
          root: 'D:\\演示\\记忆库-只读镜像',
          visibleEntries: 2,
          filesWritten: 3,
          filesRemoved: 0,
          hasHidden: true,
          at: Date.UTC(2026, 11, 17, 8, 32, 5)
        }
      })
    }
    if (key === 'vaultStatus') {
      return async () => ({ initialized: true, unlocked: false, encryptedBranchCount: 1, session: null })
    }
    return target[key]
  }
})
