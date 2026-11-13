# Unified Control Language Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give primary, ordinary, tool, segmented, status, and destructive controls stable visual and behavioral roles across the memory workspace.

**Architecture:** Extend the existing four-button guard instead of introducing a component library. Branch actions move into one shared row menu; sort and edit/preview use explicit controls; read-only metadata loses button styling. Shared material stays in `base.css`, while components keep only layout rules.

**Tech Stack:** Vue 3, existing `NavIcon`/`SelectField`, CSS tokens, static layout guard, CDP UI tests.

---

## File map

- Create `renderer/src/components/BranchMenu.vue`: one accessible menu for new child/rename/delete.
- Modify `main/repos/branches.ts`, `main/ipc/data.ts`, and `shared/ipc.ts`: return deletion impact counts without mutating data.
- Modify `renderer/src/components/BranchTree.vue`, `EntryList.vue`, `EntryEditor.vue`, and `EditorTabs.vue`.
- Modify `renderer/src/styles/base.css` and `scripts/check-layout-guards.mjs`.
- Create `scripts/verify-s16-controls.mjs` and `scripts/mutate-s16-controls.mjs`.

### Task 1: Centralize branch actions

- [ ] **Step 1: Write failing assertions**

Assert every branch row has one `[data-test="branch-menu"]`, no inline rename/delete buttons, selecting the row changes branch, and opening the menu does not select it.

- [ ] **Step 2: Build `BranchMenu.vue`**

The component accepts `branch: Branch` and emits `create-child`, `rename`, and `delete`. Use one ghost icon trigger with `aria-haspopup="menu"`; teleport a `.ctl-menu`; make Delete the only `.btn-danger`/danger menu item.

```vue
<button class="btn-ghost tool-button" data-test="branch-menu" aria-label="分支操作" @click.stop="open = !open">
  <NavIcon name="more" />
</button>
```

- [ ] **Step 3: Replace BranchTree inline actions**

Keep row click and disclosure click separate. Route menu events to the existing parent emits; do not duplicate rename/delete logic in `BranchMenu.vue`.

- [ ] **Step 4: Run tests**

Run: `npm run build && npm run verify:s16:controls`
Expected: branch menu behavior passes.

- [ ] **Step 5: Add deletion impact instead of a generic prompt**

Add a read-only contract:

```ts
export interface BranchImpact {
  childBranches: number
  entries: number
  sideRefs: number
}

branchImpact(branchId: string): Promise<BranchImpact>
```

Implement it in `main/repos/branches.ts` with three `COUNT(*)` queries scoped to non-deleted rows, expose it through `main/ipc/data.ts`, and load it only when Delete is chosen. The confirmation text must be `“分支名”包含 N 个子分支、M 条条目、R 个旁支引用，当前不能直接删除。` when any count is non-zero; only an empty branch gets the final destructive confirmation.

- [ ] **Step 6: Verify impact and no mutation**

Seed one child, entry, and side reference; call `branchImpact`; assert `1/1/1` and assert all row counts are unchanged. The UI verifier must reject a delete attempt before calling `removeBranch` when any count is non-zero.

### Task 2: Normalize sort, actions, and status

- [ ] **Step 1: Add semantic assertions**

Assert one primary action per region, sort has `aria-pressed` and readable label, Import/AI Extract/New are text buttons, Edit/Preview uses a segmented group, and status elements are not `<button>`.

- [ ] **Step 2: Apply the roles**

Use:

```vue
<div class="segmented" role="group" aria-label="编辑模式">
  <button :aria-pressed="!preview" @click="preview = false">编辑</button>
  <button :aria-pressed="preview" @click="preview = true">预览</button>
</div>
```

Use `.btn-primary` only for Save/New as appropriate, `.btn-secondary` for text actions, `.btn-ghost` for tool icons, and `<span class="status-text">` for timestamps/security/dirty status.

- [ ] **Step 3: Extend the static guard**

Add checks that forbid `ctl-btn mini primary`, forbid icon-only buttons without `aria-label` or `title`, and forbid branch rows containing direct delete/rename buttons outside `BranchMenu.vue`.

- [ ] **Step 4: Run static and UI checks**

Run: `npm run check:layout && npm run build && npm run verify:s16:controls`
Expected: all pass.

### Task 3: Mutation, full verification, screenshot

- [ ] **Step 1: Mutate a menu click to bubble**

Temporarily remove `.stop` from the branch-menu trigger. The UI verifier must fail because the browsing branch changes.

- [ ] **Step 2: Mutate a status into a button**

Temporarily replace one status span with a button. The static/UI guard must fail.

- [ ] **Step 3: Restore and verify**

Run: `npm run mutate:s16:controls && npm run verify && npm run build && npm run verify:s46:ui && npm run verify:s14b:ui && npm run verify:s16:controls`
Expected: both mutations red; restored tree green.

- [ ] **Step 4: Capture and commit after approval**

Save `docs/assets/s16-controls.png`, ask the user, then:

```bash
git add package.json renderer/src/components/BranchMenu.vue renderer/src/components/BranchTree.vue renderer/src/components/EntryList.vue renderer/src/components/EntryEditor.vue renderer/src/components/EditorTabs.vue renderer/src/styles/base.css scripts/check-layout-guards.mjs scripts/verify-s16-controls.mjs scripts/mutate-s16-controls.mjs docs/assets/s16-controls.png
git commit -m "refactor(s16): 统一工作台控件语义"
```
