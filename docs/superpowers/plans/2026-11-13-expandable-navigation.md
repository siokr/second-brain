# Expandable Navigation and Memory Sidebar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the main navigation independently expandable and keep branch/tree and entry/list regions continuously available with a remembered splitter.

**Architecture:** `IconRail.vue` becomes a two-state navigation with labels; its width is derived from icon size tokens rather than fixed at 56px. `MemorySidebar.vue` always renders the tree and list and retains only the splitter height. `App.vue` no longer owns `treeOpen`.

**Tech Stack:** Vue 3, CSS custom properties, localStorage, CDP layout verification.

---

## File map

- Modify `renderer/src/components/IconRail.vue`, `renderer/src/composables/useUiScale.ts`, and `renderer/src/styles/base.css`.
- Modify `renderer/src/components/MemorySidebar.vue`, `renderer/src/components/EntryList.vue`, and `renderer/src/App.vue`.
- Modify `scripts/verify-s46-ui.mjs`; create `scripts/verify-s16-navigation.mjs` and `scripts/mutate-s16-navigation.mjs`.

### Task 1: Expand/collapse the main navigation

- [ ] **Step 1: Add failing layout assertions**

Verify `[data-test="nav-toggle"]` exists, expanded navigation displays labels, collapsed navigation hides labels but keeps all buttons, and reload remembers the state.

- [ ] **Step 2: Run red**

Run: `npm run build && node scripts/verify-s16-navigation.mjs`
Expected: FAIL because the toggle and labels do not exist.

- [ ] **Step 3: Implement state and markup**

In `IconRail.vue`:

```ts
const NAV_OPEN_KEY = 'second-brain:nav-expanded'
const expanded = ref(readBool(NAV_OPEN_KEY, true))
function toggleExpanded(): void {
  expanded.value = !expanded.value
  writeBool(NAV_OPEN_KEY, expanded.value)
}
```

Apply `:class="{ expanded }"`, render `<span class="nav-label">{{ item.label }}</span>`, and add a `data-test="nav-toggle"` button. Expanded width is `var(--nav-expanded-w)`; collapsed width is `var(--nav-collapsed-w)`.

- [ ] **Step 4: Couple icon size to geometry**

In `useUiScale.apply()` write:

```ts
root.style.setProperty('--icon-size', `${iconPx.value}px`)
root.style.setProperty('--nav-collapsed-w', `${Math.max(48, iconPx.value + 36)}px`)
root.style.setProperty('--nav-row-h', `${Math.max(36, iconPx.value + 22)}px`)
root.style.setProperty('--nav-expanded-w', `${Math.max(152, iconPx.value + 136)}px`)
```

Use these variables in `IconRail.vue`; remove fixed `56px`, `44px`, and `40px` navigation geometry.

- [ ] **Step 5: Verify green**

Run: `npm run build && npm run verify:s16:navigation`
Expected: state persistence and icon/spacing linkage pass.

### Task 2: Keep branch tree and entry list visible

- [ ] **Step 1: Add failing assertions**

Assert `.tree-part` and `.list-part` both exist without opening a disclosure; selecting a branch leaves `.tree-part` visible; dragging the splitter changes and persists its height.

- [ ] **Step 2: Remove tree disclosure state**

Delete `treeOpen` and `pickBranch` from `App.vue`. Pass `selectBranch` directly. Remove `expanded` from `MemorySidebar` props and remove the `v-if="expanded"` guards. Remove `treeOpen` and `toggle-tree` from `EntryList`.

- [ ] **Step 3: Give each region one heading**

Render `分支` above the tree and current branch name/count/sort above the list. Do not render a duplicate breadcrumb above the tree.

- [ ] **Step 4: Verify layout at 1280 and 960**

Run: `npm run build && npm run verify:s46:ui && npm run verify:s16:navigation`
Expected: both regions visible; editor width remains within updated S4.6 thresholds; no horizontal overflow.

### Task 3: Mutation, full verification, screenshot

- [ ] **Step 1: Prove the test goes red**

The mutation runner restores `treeOpen.value = false` on selection and freezes `.rail` at `56px`; the verifier must fail tree visibility and size linkage.

- [ ] **Step 2: Restore and run all checks**

Run: `npm run mutate:s16:navigation && npm run verify && npm run build && npm run verify:s46:ui && npm run verify:s14b:ui && npm run verify:s16:navigation`
Expected: mutation red, restored green, all suites green.

- [ ] **Step 3: Capture evidence**

Save `docs/assets/s16-navigation-expanded.png` and `docs/assets/s16-navigation-collapsed.png` at 1280px width.

- [ ] **Step 4: Ask, then commit**

```bash
git add package.json renderer/src/App.vue renderer/src/components/IconRail.vue renderer/src/components/MemorySidebar.vue renderer/src/components/EntryList.vue renderer/src/composables/useUiScale.ts renderer/src/lib/storage.ts renderer/src/styles/base.css scripts/verify-s46-ui.mjs scripts/verify-s16-navigation.mjs scripts/mutate-s16-navigation.mjs docs/assets/s16-navigation-expanded.png docs/assets/s16-navigation-collapsed.png
git commit -m "feat(s16): 增加可折叠导航与常驻分支侧栏"
```
