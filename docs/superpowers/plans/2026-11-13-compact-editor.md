# Compact Editor Header Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the bottom save strip with a compact editable title header, foldable properties, explicit top save, Ctrl+S, and reliable dirty-close handling.

**Architecture:** Keep all draft state in the existing tab composables. `EntryEditor.vue` owns only presentation and the persisted property-fold preference; `App.vue` owns the save shortcut and error/success state. Existing inline three-choice tab close confirmation remains the single close path.

**Tech Stack:** Vue 3, TypeScript, localStorage helpers, existing editor-tab CDP tests.

---

## File map

- Modify `renderer/src/components/EntryEditor.vue`: compact header and foldable properties.
- Modify `renderer/src/App.vue`: Ctrl+S and visible save result.
- Modify `renderer/src/components/EditorTabs.vue`: preserve three-choice dirty close and improve status semantics.
- Modify `shared/ipc.ts`, `main/ipc/data.ts`, and `renderer/src/components/DetailPane.vue`: expose and render S15 history.
- Create `scripts/verify-s16-editor.mjs` and `scripts/mutate-s16-editor.mjs`.
- Modify `scripts/verify-s14b-ui.mjs` and `package.json` to run the new checks.

### Task 1: Add the compact/folded structure

- [ ] **Step 1: Write the failing DOM assertions**

Create `scripts/verify-s16-editor.mjs` using the existing CDP connection helpers and assert:

```js
check('顶部存在保存按钮', !!document.querySelector('[data-test="editor-save"]'))
check('属性可折叠', !!document.querySelector('[data-test="editor-properties-toggle"]'))
check('没有底部保存条', !document.querySelector('[data-test="editor-bottom-save"]'))
```

- [ ] **Step 2: Run red**

Run: `npm run build && node scripts/verify-s16-editor.mjs`
Expected: FAIL on missing top save and property toggle.

- [ ] **Step 3: Implement persisted folding**

In `EntryEditor.vue`:

```ts
import { readBool, writeBool } from '../lib/storage'
const PROPS_OPEN_KEY = 'second-brain:editor-properties-open'
const propertiesOpen = ref(readBool(PROPS_OPEN_KEY, false))
function toggleProperties(): void {
  propertiesOpen.value = !propertiesOpen.value
  writeBool(PROPS_OPEN_KEY, propertiesOpen.value)
}
```

If `readBool`/`writeBool` do not exist, add them to `renderer/src/lib/storage.ts` before using them; their contract is strict `true`/`false` serialization with the supplied fallback.

- [ ] **Step 4: Rebuild the header**

The first editor row must contain the bare title input, dirty/save status, property toggle, inspector toggle, menu, and:

```vue
<button data-test="editor-save" class="btn-primary" :disabled="!canSave || busy" @click="emit('save')">
  {{ busy ? '保存中…' : '保存' }}
</button>
```

Wrap role/branch/template/security in:

```vue
<section v-show="propertiesOpen" class="editor-properties" data-test="editor-properties">
  <!-- existing property controls, labels kept separate from values -->
</section>
```

- [ ] **Step 5: Run green**

Run: `npm run build && node scripts/verify-s16-editor.mjs`
Expected: header assertions pass.

### Task 2: Add Ctrl+S and visible save outcomes

- [ ] **Step 1: Add failing keyboard assertions**

The verifier edits the title, dispatches `keydown` with `{ctrlKey:true,key:'s'}`, waits for the dirty dot to disappear, and asserts the stored title changed.

- [ ] **Step 2: Implement the shortcut**

In `App.vue`’s global key handler, before Ctrl+K:

```ts
if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
  event.preventDefault()
  if (canSave.value && !busy.value) void saveEntry()
  return
}
```

Add `saveMessage = ref<string | null>(null)`; set `已保存` only after `saveEntry` succeeds and keep `error` visible in the editor header on failure.

- [ ] **Step 3: Verify keyboard and failure retention**

Run: `npm run build && npm run verify:s16:editor`
Expected: Ctrl+S saves; a forced rejected bridge update leaves title/body and dirty state intact.

### Task 3: Put version history in the inspector

- [ ] **Step 1: Write failing IPC and UI assertions**

Add verifier checks that opening the inspector for a saved entry shows a “版本历史” section, lists saved timestamps, and exposes a Restore action. Add a data assertion that a restore first saves the current content, so the action can be undone.

- [ ] **Step 2: Add bridge contracts**

In `shared/ipc.ts` add channels and bridge methods:

```ts
ENTRY_HISTORY_LIST: 'data:entries:history:list',
ENTRY_HISTORY_RESTORE: 'data:entries:history:restore',

listEntryHistory(entryId: string): Promise<EntryHistory[]>
restoreEntryHistory(input: { entryId: string; historyId: string }): Promise<Entry>
```

Register both handlers in `main/ipc/data.ts`, validating each ID with the existing `text(..., 64)` helper and calling the existing repository methods.

- [ ] **Step 3: Render history in DetailPane**

Load history whenever `entryId` changes. Show newest first with timestamp and title, no raw encrypted values. Disable Restore for locked history and show “解锁保险库后查看”。On Restore, emit the returned `Entry` to App; App reopens it in the existing tab, refreshes list/details, and retains the current browser branch.

- [ ] **Step 4: Verify restore is reversible**

Run: `npm run verify:s15 && npm run build && npm run verify:s16:editor`
Expected: restoring V1 creates a snapshot of the pre-restore current content; restoring that snapshot returns to the former current content.

### Task 4: Prove close choices and fold persistence

- [ ] **Step 1: Extend the verifier**

Assert: dirty close opens exactly three actions; Cancel keeps tab; Discard closes without write; Save and close writes then closes. Toggle properties, reload, and assert the same state returns.

- [ ] **Step 2: Run red/green mutation**

`mutate-s16-editor.mjs` temporarily removes `event.preventDefault()` or changes `writeBool` to a no-op. Run the verifier and require red, restore, then require green.

- [ ] **Step 3: Full verification and screenshot**

Run: `npm run verify && npm run build && npm run verify:s46:ui && npm run verify:s14b:ui && npm run verify:s16:editor`
Expected: all green. Capture compact and expanded states as `docs/assets/s16-editor-compact.png` and `docs/assets/s16-editor-expanded.png`.

- [ ] **Step 4: Ask, then commit**

```bash
git add package.json shared/ipc.ts main/ipc/data.ts renderer/src/App.vue renderer/src/components/DetailPane.vue renderer/src/components/EntryEditor.vue renderer/src/components/EditorTabs.vue renderer/src/lib/storage.ts scripts/verify-s16-editor.mjs scripts/mutate-s16-editor.mjs docs/assets/s16-editor-compact.png docs/assets/s16-editor-expanded.png
git commit -m "feat(s16): 收紧编辑器并上移保存操作"
```
