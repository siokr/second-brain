export interface RestoreHeaderView {
  at: number
  appVersion: string
  schemaVersion: number
  counts: { table: string; count: number }[]
  hasVaultMeta: boolean
  keySlots: ('password' | 'recovery')[]
  databaseBytes: number
}

export interface RestorePackagePreview {
  selectionToken: string
  fileName: string
  header: RestoreHeaderView
}

export interface RestoreRunInput {
  selectionToken: string
  targetName: string
  key: { kind: 'password' | 'recovery'; value: string }
}

export interface RestoreParentSelection {
  parentDir: string
}

export type RestoreRunOutcome =
  | {
      ok: true
      targetDir: string
      databasePath: string
      vaultMetaPath: string | null
      completionMarkerPath: string
      header: RestoreHeaderView
    }
  | {
      ok: false
      code: 'INVALID_INPUT' | 'RESTORE_FAILED'
      message: string
      hint: string
    }
