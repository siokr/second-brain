require('./s17-graph-ui-preload.cjs')
const base = window.bridge
window.bridge = new Proxy(base, {
  get(target, key) {
    if (key === 'listRoles') return async () => [{ id: 'r1', name: '演示角色', color: '#5588cc', createdAt: 1, updatedAt: 1 }]
    if (key === 'listBranches') return async () => [{ id: 'b1', roleId: 'r1', parentId: null, name: '公开分支', security: 'public', sort: 0, createdAt: 1, updatedAt: 1 }]
    if (key === 'roleStats') return async () => [{ roleId: 'r1', branchCount: 2, entryCount: 1, visibleOnly: true }]
    if (key === 'vaultStatus') return async () => ({ initialized: true, unlocked: false, encryptedBranchCount: 1, session: null })
    return target[key]
  }
})
