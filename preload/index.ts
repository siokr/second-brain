import { contextBridge, ipcRenderer } from 'electron'
import { QA_SEND_IPC, QA_LOCAL_IPC } from '../shared/qa'
import { IPC, type BridgeApi } from '../shared/ipc'

/**
 * 渲染进程能力的唯一入口。
 * 只暴露"具体函数"，绝不暴露 ipcRenderer 本身。
 */
const bridge: BridgeApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC.APP_INFO),

  listRoles: () => ipcRenderer.invoke(IPC.ROLES_LIST),
  createRole: (input) => ipcRenderer.invoke(IPC.ROLES_CREATE, input),
  roleStats: () => ipcRenderer.invoke(IPC.ROLES_STATS),

  listBranches: (roleId) => ipcRenderer.invoke(IPC.BRANCHES_LIST, roleId),
  createBranch: (input) => ipcRenderer.invoke(IPC.BRANCHES_CREATE, input),
  renameBranch: (input) => ipcRenderer.invoke(IPC.BRANCHES_RENAME, input),
  moveBranch: (input) => ipcRenderer.invoke(IPC.BRANCHES_MOVE, input),
  branchImpact: (branchId) => ipcRenderer.invoke(IPC.BRANCHES_IMPACT, branchId),
  removeBranch: (branchId) => ipcRenderer.invoke(IPC.BRANCHES_REMOVE, branchId),
  branchWeights: (roleId) => ipcRenderer.invoke(IPC.BRANCH_WEIGHTS, roleId),

  createEntry: (input) => ipcRenderer.invoke(IPC.ENTRIES_CREATE, input),
  updateEntry: (input) => ipcRenderer.invoke(IPC.ENTRIES_UPDATE, input),
  removeEntry: (entryId) => ipcRenderer.invoke(IPC.ENTRIES_REMOVE, entryId),
  listEntries: (branchId) => ipcRenderer.invoke(IPC.ENTRIES_LIST, branchId),
  listEntryHistory: (entryId) => ipcRenderer.invoke(IPC.ENTRIES_HISTORY_LIST, entryId),
  restoreEntryHistory: (entryId, historyId) => ipcRenderer.invoke(IPC.ENTRIES_HISTORY_RESTORE, entryId, historyId),

  listTemplates: () => ipcRenderer.invoke(IPC.TEMPLATES_LIST),
  createTemplate: (input) => ipcRenderer.invoke(IPC.TEMPLATES_CREATE, input),
  updateTemplate: (input) => ipcRenderer.invoke(IPC.TEMPLATES_UPDATE, input),
  mergeTemplates: (input) => ipcRenderer.invoke(IPC.TEMPLATES_MERGE, input),
  removeTemplate: (templateId) => ipcRenderer.invoke(IPC.TEMPLATES_REMOVE, templateId),

  addAttachment: (input) => ipcRenderer.invoke(IPC.ATTACHMENTS_ADD, input),
  listAttachments: (entryId) => ipcRenderer.invoke(IPC.ATTACHMENTS_LIST, entryId),
  readAttachment: (sha256) => ipcRenderer.invoke(IPC.ATTACHMENTS_BYTES, sha256),

  addRef: (input) => ipcRenderer.invoke(IPC.REFS_ADD, input),
  listRefs: (entryId) => ipcRenderer.invoke(IPC.REFS_LIST, entryId),
  listSideEntries: (branchId) => ipcRenderer.invoke(IPC.REFS_BY_BRANCH, branchId),
  setRefWeight: (input) => ipcRenderer.invoke(IPC.REFS_SET_WEIGHT, input),
  removeRef: (refId) => ipcRenderer.invoke(IPC.REFS_REMOVE, refId),

  touchVisit: (target, id) => ipcRenderer.invoke(IPC.WEIGHTS_TOUCH, target, id),

  testAiConnection: () => ipcRenderer.invoke(IPC.AI_TEST_CONNECTION),
  aiStatus: () => ipcRenderer.invoke(IPC.AI_STATUS),
  saveAiConfig: (payload) => ipcRenderer.invoke(IPC.AI_SAVE_CONFIG, payload),
  aiExtract: (payload) => ipcRenderer.invoke(IPC.AI_EXTRACT, payload),
  aiApply: (payload) => ipcRenderer.invoke(IPC.AI_APPLY, payload),
  aiSuggestTree: (payload) => ipcRenderer.invoke(IPC.AI_SUGGEST_TREE, payload),
  applyTree: (payload) => ipcRenderer.invoke(IPC.TREE_APPLY, payload),

  pickImportFiles: () => ipcRenderer.invoke(IPC.IMPORT_PICK),
  prepareImport: (payload) => ipcRenderer.invoke(IPC.IMPORT_PREPARE, payload),
  processImportItem: (payload) => ipcRenderer.invoke(IPC.IMPORT_PROCESS, payload),
  confirmImport: (payload) => ipcRenderer.invoke(IPC.IMPORT_CONFIRM, payload),
  currentImportJob: () => ipcRenderer.invoke(IPC.IMPORT_CURRENT),
  clearImportJob: () => ipcRenderer.invoke(IPC.IMPORT_CLEAR),

  mirrorStatus: () => ipcRenderer.invoke(IPC.MIRROR_STATUS),
  mirrorSync: () => ipcRenderer.invoke(IPC.MIRROR_SYNC),
  chooseMirrorRoot: () => ipcRenderer.invoke(IPC.MIRROR_CHOOSE_ROOT),

  vaultStatus: () => ipcRenderer.invoke(IPC.VAULT_STATUS),
  vaultInitialize: (password) => ipcRenderer.invoke(IPC.VAULT_INITIALIZE, password),
  vaultUnlock: (password) => ipcRenderer.invoke(IPC.VAULT_UNLOCK, password),
  vaultUnlockWithRecovery: (code) => ipcRenderer.invoke(IPC.VAULT_UNLOCK_RECOVERY, code),
  vaultLock: () => ipcRenderer.invoke(IPC.VAULT_LOCK),
  vaultChangePassword: (payload) => ipcRenderer.invoke(IPC.VAULT_CHANGE_PASSWORD, payload),
  vaultResetPassword: (payload) => ipcRenderer.invoke(IPC.VAULT_RESET_PASSWORD, payload),
  vaultVerifyRecovery: (code) => ipcRenderer.invoke(IPC.VAULT_VERIFY_RECOVERY, code),
  vaultPendingMigration: () => ipcRenderer.invoke(IPC.VAULT_PENDING_MIGRATION),
  vaultMigrate: () => ipcRenderer.invoke(IPC.VAULT_MIGRATE),
  exportData: (payload) => ipcRenderer.invoke(IPC.EXPORT_DATA, payload),

  backupStatus: () => ipcRenderer.invoke(IPC.BACKUP_STATUS),
  backupSetPassword: (password) => ipcRenderer.invoke(IPC.BACKUP_SET_PASSWORD, password),
  backupClearPassword: () => ipcRenderer.invoke(IPC.BACKUP_CLEAR_PASSWORD),
  backupUpdate: (patch) => ipcRenderer.invoke(IPC.BACKUP_UPDATE, patch),
  backupRun: () => ipcRenderer.invoke(IPC.BACKUP_RUN),
  backupRestorePickPackage: () => ipcRenderer.invoke(IPC.BACKUP_RESTORE_PICK_PACKAGE),
  backupRestorePickParent: (selectionToken) => ipcRenderer.invoke(IPC.BACKUP_RESTORE_PICK_PARENT, selectionToken),
  backupRestoreRun: (input) => ipcRenderer.invoke(IPC.BACKUP_RESTORE_RUN, input),

  qaPreview: payload => ipcRenderer.invoke(QA_SEND_IPC.PREVIEW, payload),
  qaConfirm: previewId => ipcRenderer.invoke(QA_SEND_IPC.CONFIRM, previewId),
  qaCancel: () => ipcRenderer.send(QA_SEND_IPC.CANCEL),
  qaBranches: () => ipcRenderer.invoke(IPC.QA_BRANCHES),
  qaRole: (roleId) => ipcRenderer.send(IPC.QA_ROLE, roleId),
  qaHybrid: (payload, question) => ipcRenderer.invoke(QA_LOCAL_IPC.HYBRID, payload, question),
  qaDownload: () => ipcRenderer.invoke(QA_LOCAL_IPC.DOWNLOAD),
  qaSearch: (payload) => ipcRenderer.invoke(IPC.QA_SEARCH, payload),
  qaLocate: (payload) => ipcRenderer.invoke(IPC.QA_LOCATE, payload),
  qaClear: () => ipcRenderer.send(IPC.QA_CLEAR),
  onQaInvalidated: (callback) => {
    const notify = () => callback()
    ipcRenderer.on(IPC.QA_INVALIDATED, notify)
    return () => { ipcRenderer.removeListener(IPC.QA_INVALIDATED, notify) }
  },
  searchRun: (payload) => ipcRenderer.invoke(IPC.SEARCH_RUN, payload),

  statsQuery: () => ipcRenderer.invoke(IPC.STATS_QUERY),

  graphLayout: () => ipcRenderer.invoke(IPC.GRAPH_LAYOUT),
  graphQuery: (input) => ipcRenderer.invoke(IPC.GRAPH_QUERY, input),
  graphSavePosition: (input) => ipcRenderer.invoke(IPC.GRAPH_SAVE_POSITION, input),
  graphClearPositions: (input) => ipcRenderer.invoke(IPC.GRAPH_CLEAR_POSITIONS, input),
  graphSetExpanded: (input) => ipcRenderer.invoke(IPC.GRAPH_SET_EXPANDED, input)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('bridge', bridge)
} else {
  // 正常不会走到这里（contextIsolation 恒为 true），仅作兜底
  ;(globalThis as unknown as { bridge: BridgeApi }).bridge = bridge
}
