# Branch and Editor State Decoupling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the branch tree open and let an entry change its destination branch without switching the browser branch, closing tabs, or clearing the draft.

**Architecture:** Extend the existing update contract so a repository transaction can move an entry, rewrap its complete history when encryption boundaries change, and adjust branch weights atomically. Store `primaryBranchId` in each editor tab’s content so the draft owns its destination independently of `activeBranchId`; branch selection then only reloads the list while saved tabs remain open.

**Tech Stack:** Vue 3 Composition API, TypeScript, Electron bridge, existing CDP UI verifier.

---

## File map

- Modify `renderer/src/composables/useEditorTabs.ts`: add branch ownership to tab snapshots.
- Modify `renderer/src/composables/useEntrySession.ts`: create/update using the draft branch.
- Modify `renderer/src/composables/useTabActions.ts`: stop treating branch changes as tab destruction.
- Modify `renderer/src/App.vue`: separate `activeBranchId` and `draft.primaryBranchId`; keep tree open.
- Modify `renderer/src/components/EntryEditor.vue`: show/edit the draft destination branch.
- Create `scripts/verify-s16-state.mjs`: permanent UI assertions for the reported blank-editor bug.
- Create `scripts/verify-s16-move.ts`: repository assertions for plaintext/encrypted/history moves and rollback.
- Create `scripts/mutate-s16-move.mjs`: prove history rewrapping and rollback assertions turn red.
- Create `scripts/mutate-s16-state.mjs`: restore the old coupling and prove the verifier turns red.
- Modify `package.json`: add `verify:s16:move`, `mutate:s16:move`, `verify:s16:state`, and `mutate:s16:state`; include the data verifier in `npm run verify`.

### Task 1: Add an atomic repository move contract

- [ ] **Step 1: Write the failing repository test**

Create `scripts/verify-s16-move.ts`. Build a source and target branch, create an entry, save two body revisions, then call:

```ts
const moved = repos.entries.update(entry.id, { primaryBranchId: target.id })
equal(moved.primaryBranchId, target.id)
equal(repos.entries.listHistory(entry.id).length, 2)
equal(repos.entries.restoreHistory(entry.id, history[0].id).bodyMd, history[0].bodyMd)
```

Add four cases: public → public; public → encrypted; encrypted → another encrypted branch; encrypted → public. For every case assert the current content and every history version round-trip, source/target weights change by `-1/+1`, and a raw SQLite scan does not expose plaintext in encrypted targets.

- [ ] **Step 2: Run red**

Run: `tsc -p tsconfig.verify.json && node --disable-warning=ExperimentalWarning out/verify/scripts/verify-s16-move.js`
Expected: TypeScript rejects `primaryBranchId` in `UpdateEntryInput`.

- [ ] **Step 3: Extend shared and repository types**

In `shared/ipc.ts` and `main/repos/entries.ts`:

```ts
export interface UpdateEntryPayload {
  entryId: string
  primaryBranchId?: string
  // existing fields stay unchanged
}

export interface UpdateEntryInput {
  primaryBranchId?: string
  // existing fields stay unchanged
}
```

In `main/ipc/data.ts`, validate and forward the optional branch:

```ts
primaryBranchId: payload?.primaryBranchId === undefined
  ? undefined
  : text(payload.primaryBranchId, '分支', 64),
```

- [ ] **Step 4: Implement plaintext-to-target storage helpers**

Add focused helpers in `main/repos/entries.ts`:

```ts
function sealTextFor(branchId: string, entryId: string, field: string, plain: string, sensitive: boolean): string {
  return sensitive ? requireCrypto().seal(branchId, entryId, field, plain) : plain
}

function sealFieldsFor(branchId: string, entryId: string, fields: Record<string, FieldValue>, sensitive: boolean): string {
  return JSON.stringify(Object.fromEntries(Object.entries(fields).map(([key, value]) => [
    key,
    sensitive ? requireCrypto().sealValue(branchId, entryId, key, value) : value
  ])))
}
```

Before the transaction, hydrate the current entry and every history row with the source branch. If any result is `locked`, throw `VaultError('NO_KEY', '移动加密条目前，需要先解锁源分支和目标分支。')`. Resolve the target branch and call `assertSecurity(target.security, nextSecurity)`.

- [ ] **Step 5: Rewrap everything inside one transaction**

Inside `repo.update`, compute `sourceBranchId`, `targetBranchId`, and `moving`. In the existing transaction:

1. Insert the pre-save history when `historyChanged` is true.
2. Re-query every history row so the just-inserted version is included.
3. Convert each row to plaintext with `hydrateHistory(row, sourceBranchId)`.
4. Rewrite title/body/fields with `sealTextFor`/`sealFieldsFor` using `targetBranchId`.
5. Update `entry.primary_branch_id` and current content together.
6. Call `weights.addRefIn('branch', sourceBranchId, -1)` and target `+1` only when moving.

Do not create a history version for a branch-only move: D34 tracks content versions, not location changes.

- [ ] **Step 6: Add rollback assertions**

Lock the source, attempt encrypted → public, and assert the branch ID, raw current row, histories, and weights are byte-for-byte unchanged. Repeat with an unavailable target key for public → encrypted.

- [ ] **Step 7: Run green**

Run: `npm run verify:s16:move`
Expected: all move, history, encryption, weight, and rollback assertions pass.

- [ ] **Step 8: Prove the test turns red**

`mutate-s16-move.mjs` performs two isolated mutations: skip history rewriting; move the branch ID outside the transaction. Each mutation must make `verify:s16:move` fail, then restoration must pass.

### Task 2: Put the destination branch in every tab

- [ ] **Step 1: Write the failing source assertion**

Create `scripts/verify-s16-state.mjs` with an initial structural guard:

```js
import fs from 'node:fs'
import assert from 'node:assert/strict'

const tabs = fs.readFileSync('renderer/src/composables/useEditorTabs.ts', 'utf8')
assert.match(tabs, /primaryBranchId: string/)
assert.match(tabs, /primaryBranchId: entry\.primaryBranchId/)
console.log('✅ S16 状态结构：2 项断言')
```

- [ ] **Step 2: Run it and confirm red**

Run: `node scripts/verify-s16-state.mjs`
Expected: FAIL at `primaryBranchId: string`.

- [ ] **Step 3: Extend the tab content**

In `useEditorTabs.ts`, add the field and make blank tabs receive the current branch:

```ts
export interface TabContent {
  title: string
  bodyMd: string
  security: SecurityLevel
  roleIds: string[]
  primaryBranchId: string
  templateId: string
  fields: Record<string, FieldValue>
}

function emptyContent(roleId: string | null, branchId = ''): TabContent {
  return {
    title: '', bodyMd: '', security: 'public', roleIds: roleId ? [roleId] : [],
    primaryBranchId: branchId, templateId: '', fields: {}
  }
}
```

Add `primaryBranchId` to `draft`, `readDraft`, `writeDraft`, `open(entry)`, and change `openBlank(roleId, branchId)` to call `emptyContent(roleId, branchId)`.

- [ ] **Step 4: Run the assertion and typecheck**

Run: `node scripts/verify-s16-state.mjs && npm run typecheck:web`
Expected: the structural assertions pass; typecheck reports the call sites that still need the new `openBlank` signature.

### Task 3: Save against the draft branch

- [ ] **Step 1: Add failing assertions**

Append:

```js
const session = fs.readFileSync('renderer/src/composables/useEntrySession.ts', 'utf8')
assert.match(session, /primaryBranchId: deps\.draft\.primaryBranchId/)
assert.doesNotMatch(session, /primaryBranchId: deps\.activeBranchId\.value/)
```

Run: `node scripts/verify-s16-state.mjs`
Expected: FAIL because creation still uses `activeBranchId`.

- [ ] **Step 2: Update session dependencies and save payloads**

Remove `activeBranchId` from `EntrySessionDeps`. Use:

```ts
function newEntry(branchId: string): void {
  deps.openBlank(deps.activeRoleId.value || null, branchId)
  clearSurroundings()
}

const base = {
  primaryBranchId: deps.draft.primaryBranchId,
  title: deps.draft.title.trim(),
  bodyMd: deps.draft.bodyMd,
  security: deps.draft.security,
  roleIds: [...deps.draft.roleIds],
  templateId: deps.draftTemplateId.value || null,
  fields: { ...deps.draftFields.value }
}
```

Call `window.bridge.updateEntry({ entryId: editingId, ...base })`; for creation pass the same `base` without reading browser state.

- [ ] **Step 3: Update App bindings**

Change:

```ts
const canSave = computed(() => draft.title.trim().length > 0 && draft.primaryBranchId !== '')
```

Call `newEntry(activeBranchId.value)`, pass `draft.primaryBranchId` as the editor branch value, and set it from the editor branch picker without changing `activeBranchId`.

- [ ] **Step 4: Verify green**

Run: `node scripts/verify-s16-state.mjs && npm run typecheck:web`
Expected: PASS.

### Task 4: Stop branch selection from destroying tabs

- [ ] **Step 1: Add failing guards**

```js
const app = fs.readFileSync('renderer/src/App.vue', 'utf8')
assert.doesNotMatch(app, /async function selectBranch[\s\S]*?confirmDiscardTabs\(\)/)
assert.doesNotMatch(app, /async function selectBranch[\s\S]*?cancelEdit\(\)/)
assert.doesNotMatch(app, /function pickBranch[\s\S]*?treeOpen\.value = false/)
```

Run: `node scripts/verify-s16-state.mjs`
Expected: all three guards fail against the old behavior.

- [ ] **Step 2: Make browsing branch selection list-only**

Implement:

```ts
async function selectBranch(branchId: string): Promise<void> {
  activeBranchId.value = branchId
  await run(async () => {
    await Promise.all([loadEntries(), loadSide()])
    await window.bridge.touchVisit('branch', branchId)
  })
}

async function pickBranch(branchId: string): Promise<void> {
  if (branchId !== activeBranchId.value) await selectBranch(branchId)
}
```

Role changes may still ask before clearing tabs because role identity changes; branch changes may not.

- [ ] **Step 3: Add the real UI regression**

Extend `verify-s16-state.mjs` using the existing CDP helpers from `verify-s14b-ui.mjs`: open an entry, change its body, select another branch, then assert the same tab and body remain. Change the draft branch, assert the left breadcrumb stays unchanged, save, and assert the tab stays open while the stored entry’s branch changes.

- [ ] **Step 4: Build and run UI verification**

Run: `npm run build && npm run verify:s16:state`
Expected: `✅ S16 状态验收通过` with no blank editor.

### Task 5: Prove the regression test can fail

- [ ] **Step 1: Create the mutation runner**

Create `scripts/mutate-s16-state.mjs` that copies `App.vue`, injects `cancelEdit()` after `activeBranchId.value = branchId`, runs `npm run build && npm run verify:s16:state`, requires a non-zero exit, restores the file in `finally`, then reruns green.

- [ ] **Step 2: Run red then green**

Run: `npm run mutate:s16:state`
Expected: mutation phase fails on retained tab/body assertions; restored phase passes.

- [ ] **Step 3: Run repository verification and capture the UI**

Run: `npm run verify && npm run verify:s16:move && npm run build && npm run verify:s46:ui && npm run verify:s14b:ui && npm run verify:s16:state`
Expected: all green. Save `docs/assets/s16-state-branch-move.png` showing the unchanged editor tab after moving an entry.

- [ ] **Step 4: Ask for confirmation, then commit**

After the user says “可以”:

```bash
git add package.json shared/ipc.ts main/ipc/data.ts main/repos/entries.ts renderer/src/App.vue renderer/src/components/EntryEditor.vue renderer/src/composables/useEditorTabs.ts renderer/src/composables/useEntrySession.ts renderer/src/composables/useTabActions.ts scripts/verify-s16-move.ts scripts/mutate-s16-move.mjs scripts/verify-s16-state.mjs scripts/mutate-s16-state.mjs docs/assets/s16-state-branch-move.png
git commit -m "fix(s16): 解耦浏览分支与条目移动"
```
