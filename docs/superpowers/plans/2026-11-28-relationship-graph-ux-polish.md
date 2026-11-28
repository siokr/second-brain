# Relationship Graph UX Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the relationship graph readable, reliably draggable, compact, and easier to operate without changing graph data or privacy semantics.

**Architecture:** Keep graph preferences and normalized visual tokens in small renderer-only modules. Split the current crowded `GraphPanel` into a thin coordinator plus a right-side workbench, then update each renderer independently: shared visual policy, 3D hit/session positioning, and phased 2D labels. Preserve the existing IPC, privacy model, fallback behavior, and real Electron verification strategy.

**Tech Stack:** Electron, Vue 3, TypeScript, Three.js, d3-force-3d, Canvas 2D, SQLite-backed graph position preferences, Node verification scripts.

---

## File map

- Create `renderer/src/graph/graphVisuals.ts`: normalize appearance, contrast, node radii, hit radii, and semantic colors.
- Create `renderer/src/graph/useGraphSessionPositions.ts`: own non-persistent 2D/3D dragged positions and reset semantics.
- Create `renderer/src/components/GraphWorkbench.vue`: right-side “节点详情 / 显示设置” tabs and grouped settings.
- Modify `renderer/src/graph/types.ts`: add node style, contrast, and workbench preference types.
- Modify `renderer/src/graph/useGraphState.ts`: migrate/validate new UI preferences without changing query behavior.
- Modify `renderer/src/components/GraphPanel.vue`: reduce the top bar and coordinate the workbench and renderers.
- Modify `renderer/src/graph/GraphInspector.vue`: expose grouped bordered actions and session/persistent position state.
- Modify `renderer/src/graph/ForceGraph2D.vue`: phased label rendering, compact visuals, shared tokens, session positions.
- Modify `renderer/src/graph/ForceGraph3D.vue`: larger invisible hit proxy, label pointer routing, compact visuals, session positions.
- Modify `renderer/src/graph/StructureGraph.vue`: consume shared visual settings and high-contrast tokens.
- Modify `renderer/src/styles/base.css`: add graph semantic tokens and reusable bordered-control states.
- Create `scripts/verify-s18-graph-visuals.ts`: deterministic pure policy tests.
- Create `scripts/verify-s18-graph-workbench.mjs`: real Electron workbench, migration, focus, and responsive tests.
- Create `scripts/fixtures/s18-graph-ui-electron.cjs`: targeted 2D/3D interaction evidence.
- Create `scripts/mutate-s18-graph-ux.mjs`: focused mutation gates for the new guarantees.
- Modify `package.json`, `scripts/verify-s17-graph-ui.mjs`, `scripts/verify-s17-graph-performance.mjs`, and capture scripts: integrate the new gates and evidence.

### Task 1: Add validated visual preferences and shared policy

**Files:**
- Create: `renderer/src/graph/graphVisuals.ts`
- Create: `scripts/verify-s18-graph-visuals.ts`
- Modify: `renderer/src/graph/types.ts`
- Modify: `renderer/src/graph/useGraphState.ts`
- Modify: `tsconfig.verify.json`

- [ ] **Step 1: Write failing policy and migration tests**

Test exact defaults (`constellation`, `balanced`, `normal`), validation of unknown stored values, compact radii ordering, a constant 20px minimum hit target, and high-contrast colors differing from balanced colors.

```ts
assert.deepEqual(normalizeGraphVisuals({}), {
  nodeStyle: 'constellation', contrast: 'balanced', nodeSize: 'normal'
})
assert.deepEqual(['compact','normal','large'].map(size => nodeRadiusPx(size)), [3, 4.5, 6.5])
assert.equal(nodeHitRadiusPx('compact'), 20)
assert.notEqual(graphPalette('dark', 'balanced').edge, graphPalette('dark', 'high').edge)
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s18-graph-visuals.js`  
Expected: FAIL because `graphVisuals.ts` and the new preference fields do not exist.

- [ ] **Step 3: Implement the types and pure policy**

Add these types and fields:

```ts
export type GraphNodeStyle = 'constellation' | 'outline' | 'shape'
export type GraphContrast = 'balanced' | 'high'
export type GraphWorkbenchTab = 'details' | 'settings'

// GraphUiPreferences additions
nodeStyle: GraphNodeStyle
contrast: GraphContrast
workbenchTab: GraphWorkbenchTab
```

Implement pure normalizers and screen-space values in `graphVisuals.ts`. Do not import Vue, Three.js, DOM APIs, or IPC types into this module.

- [ ] **Step 4: Migrate stored UI preferences safely**

In `readPreferences()`, accept only known enum values. Map missing values to `constellation`, `balanced`, and `details`; continue clearing persisted search text. Do not change `STORAGE_KEY` unless a migration test proves why a new key is needed.

- [ ] **Step 5: Run focused and existing data tests**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s18-graph-visuals.js && npm run verify:s17:graph-data`  
Expected: visual policy assertions PASS; existing graph data and race assertions remain unchanged.

- [ ] **Step 6: Commit**

```bash
git add renderer/src/graph/types.ts renderer/src/graph/graphVisuals.ts renderer/src/graph/useGraphState.ts scripts/verify-s18-graph-visuals.ts tsconfig.verify.json
git commit -m "feat(graph): define compact visual preferences"
```

### Task 2: Split the top bar and add the right-side workbench

**Files:**
- Create: `renderer/src/components/GraphWorkbench.vue`
- Create: `scripts/verify-s18-graph-workbench.mjs`
- Modify: `renderer/src/components/GraphPanel.vue`
- Modify: `renderer/src/graph/GraphInspector.vue`
- Modify: `renderer/src/styles/base.css`

- [ ] **Step 1: Write a failing real Electron workbench test**

Assert that the top bar contains only title/count, search, refresh, and settings; settings opens the right workbench; selecting a node opens details unless the user explicitly pinned the settings tab; groups are named 数据范围、布局、节点、连线、画布、维护操作; and all action buttons expose bordered normal/focus/disabled states.

```js
assert.deepEqual(topActions, ['搜索', '刷新', '显示设置'])
assert.equal(await page.locator('[role=tab][aria-selected=true]').textContent(), '显示设置')
assert.equal(await page.locator('[data-settings-group]').count(), 6)
assert.equal(await page.locator('[data-action="open-node"]').evaluate(el => getComputedStyle(el).borderStyle), 'solid')
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npm run build && node scripts/verify-s18-graph-workbench.mjs`  
Expected: FAIL because the current toolbar still contains every setting and no tabbed workbench exists.

- [ ] **Step 3: Implement `GraphWorkbench.vue`**

Give the component one responsibility: render tabs and emit preference/action changes. Use real `role="tablist"`, `role="tab"`, and `role="tabpanel"`; support Left/Right/Home/End. Keep settings groups explicit rather than generating an opaque schema.

- [ ] **Step 4: Reduce `GraphPanel.vue` to coordination**

Keep search/refresh/settings in the header. Move relayout and clear-position actions into the workbench. Preserve existing `state.load`, `state.relayout`, `state.clearPositions`, search keyboard behavior, selection, fallback, and renderer selection.

- [ ] **Step 5: Restyle inspector actions**

Use bordered secondary buttons for state operations and one primary button for opening a branch or entry. Add `data-action` names for deterministic tests. Display “会话位置” separately from “已固定位置”.

- [ ] **Step 6: Verify responsive and keyboard behavior**

Run: `npm run build && node scripts/verify-s18-graph-workbench.mjs && npm run check:layout`  
Expected: workbench assertions PASS; layout guards still report 13/13.

- [ ] **Step 7: Commit**

```bash
git add renderer/src/components/GraphPanel.vue renderer/src/components/GraphWorkbench.vue renderer/src/graph/GraphInspector.vue renderer/src/styles/base.css scripts/verify-s18-graph-workbench.mjs
git commit -m "feat(graph): add unified relationship workbench"
```

### Task 3: Apply shared star, outline, shape, and contrast visuals

**Files:**
- Modify: `renderer/src/graph/graphVisuals.ts`
- Modify: `renderer/src/graph/ForceGraph2D.vue`
- Modify: `renderer/src/graph/ForceGraph3D.vue`
- Modify: `renderer/src/graph/StructureGraph.vue`
- Modify: `renderer/src/styles/base.css`
- Modify: `scripts/fixtures/s18-graph-ui-electron.cjs`

- [ ] **Step 1: Add failing pixel and computed-style assertions**

Cover all three node styles, balanced/high contrast, compact size ordering, selected-node emphasis, and unchanged layout/renderer preference after visual changes. Record real Canvas pixels, WebGL pixels, and SVG attributes rather than checking source text.

- [ ] **Step 2: Run the targeted fixture and verify it fails**

Run: `npm run build && node scripts/fixtures/s18-graph-ui-electron.cjs --visuals`  
Expected: FAIL because renderers do not accept `nodeStyle` or `contrast`.

- [ ] **Step 3: Implement semantic graph tokens**

Add tokens for canvas, parent edge, reference edge, node colors, selected ring, and glow. Keep paper and dark values explicit. High contrast must adjust tokens, not switch the application theme.

- [ ] **Step 4: Implement renderer-specific shapes**

2D uses Canvas paths; 3D uses cached geometry/material variants; structure view uses SVG shapes. Constellation is the default. Outline and shape modes must not add per-frame allocations. Disable or reduce glow when `degraded` or `prefers-reduced-motion` is active.

- [ ] **Step 5: Run visual and performance smoke gates**

Run: `node scripts/fixtures/s18-graph-ui-electron.cjs --visuals && node scripts/verify-s17-graph-performance.mjs`  
Expected: all visual modes differ in real output; existing 100/500/1000-node performance gates PASS.

- [ ] **Step 6: Commit**

```bash
git add renderer/src/graph/graphVisuals.ts renderer/src/graph/ForceGraph2D.vue renderer/src/graph/ForceGraph3D.vue renderer/src/graph/StructureGraph.vue renderer/src/styles/base.css scripts/fixtures/s18-graph-ui-electron.cjs
git commit -m "feat(graph): add compact constellation visuals"
```

### Task 4: Make 3D dragging reliable and session-scoped

**Files:**
- Create: `renderer/src/graph/useGraphSessionPositions.ts`
- Modify: `renderer/src/graph/ForceGraph3D.vue`
- Modify: `renderer/src/components/GraphPanel.vue`
- Modify: `renderer/src/graph/GraphInspector.vue`
- Modify: `scripts/fixtures/s18-graph-ui-electron.cjs`
- Modify: `scripts/verify-s17-graph-ui.mjs`

- [ ] **Step 1: Write failing interaction assertions**

At compact size and far camera distance, drag from both the visible node center and its label area. Assert the node moves, the camera does not rotate, the node remains at its session position after pointer-up and refresh, no database position write occurs, explicit pin writes once, and relayout clears only session positions.

Update the old `dragNoAutoPin` assertion: “not persisted” remains required, but “immediately released back to simulation” is no longer correct.

- [ ] **Step 2: Run the 3D probe and verify it fails**

Run: `npm run build && node scripts/verify-s17-graph-ui.mjs --renderer 3d`  
Expected: FAIL at the new compact-hit, label-drag, or session-position assertion.

- [ ] **Step 3: Implement session position ownership**

`useGraphSessionPositions` stores positions by renderer layout and node id in memory only. It exposes `remember`, `has`, `get`, `resetLayout`, and `clearMissingNodes`. Persistent `state.positions` remains the source for explicit 3D pins.

- [ ] **Step 4: Implement independent 3D hit targets**

Use a second invisible `InstancedMesh` or screen-space proximity pass sized from `nodeHitRadiusPx`. Keep it out of screenshots and dispose its geometry/material on rebuild/unmount. Set label elements to avoid intercepting drag, while retaining explicit click/double-click activation through a dedicated label action region or event forwarding.

- [ ] **Step 5: Keep dragged nodes fixed for the session**

On pointer-up after movement, retain `fx/fy/fz` and emit a session-position event. Do not call `graphSavePosition`. Explicit inspector pinning continues to use the existing queued IPC path.

- [ ] **Step 6: Verify drag, persistence boundaries, cleanup, and fallback**

Run: `node scripts/verify-s17-graph-ui.mjs --renderer 3d`  
Expected: compact/far/label drags PASS; session position remains; persistent writes occur only after explicit pin; RAF, observers, listeners, contexts, and proxy resources return to zero.

- [ ] **Step 7: Commit**

```bash
git add renderer/src/graph/useGraphSessionPositions.ts renderer/src/graph/ForceGraph3D.vue renderer/src/components/GraphPanel.vue renderer/src/graph/GraphInspector.vue scripts/fixtures/s18-graph-ui-electron.cjs scripts/verify-s17-graph-ui.mjs
git commit -m "fix(graph): make 3d dragging reliable"
```

### Task 5: Remove 2D label ghosting with phased rendering

**Files:**
- Modify: `renderer/src/graph/ForceGraph2D.vue`
- Modify: `scripts/fixtures/s18-graph-ui-electron.cjs`
- Modify: `scripts/verify-s17-graph-ui.mjs`

- [ ] **Step 1: Write a failing mutual-exclusion test**

Instrument the fixture to capture `data-label-phase`. During simulation, drag, pan, and zoom, expect `canvas`; after four stable frames or a bounded idle timer, expect `dom`. Assert DOM label count is zero in Canvas phase and Canvas text drawing is disabled in DOM phase.

- [ ] **Step 2: Run the 2D probe and verify it fails**

Run: `npm run build && node scripts/verify-s17-graph-ui.mjs --renderer 2d`  
Expected: FAIL because current Canvas and DOM labels overlap.

- [ ] **Step 3: Implement the phase state machine**

Use `labelPhase: 'canvas' | 'dom'`. Any simulation tick or pointer/wheel action returns to Canvas phase. A single cancellable idle transition enables DOM phase. Do not add an independent endless RAF loop.

- [ ] **Step 4: Preserve accessibility and progressive labels**

Keep the hidden listbox available in both phases. Restore only the existing progressive subset of visual DOM labels. DOM phase retains click, double-click, focus, and Enter behavior.

- [ ] **Step 5: Verify no ghosting or leaks**

Run: `node scripts/verify-s17-graph-ui.mjs --renderer 2d`  
Expected: mutual exclusion, drag pixels, label clicks, keyboard navigation, DPR redraw, performance, and cleanup all PASS.

- [ ] **Step 6: Commit**

```bash
git add renderer/src/graph/ForceGraph2D.vue scripts/fixtures/s18-graph-ui-electron.cjs scripts/verify-s17-graph-ui.mjs
git commit -m "fix(graph): phase 2d labels without ghosting"
```

### Task 6: Add focused mutations and final visual evidence

**Files:**
- Create: `scripts/mutate-s18-graph-ux.mjs`
- Modify: `scripts/capture-s17-graph.mjs`
- Modify: `scripts/verify-s17-graph-performance.mjs`
- Modify: `package.json`
- Modify: `README.md`
- Modify: `docs/m1-plan.md`
- Create: `docs/assets/s18-graph-workbench-paper.png`
- Create: `docs/assets/s18-graph-constellation-dark.png`
- Create: `docs/assets/s18-graph-high-contrast.png`

- [ ] **Step 1: Add one mutation for each new guarantee**

Mutate: constant hit radius back to visual radius; label pointer routing off; session positions cleared on pointer-up; Canvas/DOM phases both visible; balanced edge token reverted; workbench settings returned to the header. Each mutation must fail on a named check.

- [ ] **Step 2: Run mutations and verify all are caught**

Run: `node scripts/mutate-s18-graph-ux.mjs`  
Expected: PASS with the exact caught/total count and no surviving mutation.

- [ ] **Step 3: Capture real product evidence**

Capture paper workbench, default dark constellation, and dark high-contrast mode from the real Electron renderer. Each screenshot must show actual nodes, edges, the compact top bar, and the right workbench; no prototype HTML or synthetic SVG may be used as final evidence.

- [ ] **Step 4: Run the final verification suite**

Run: `npm run verify`  
Expected: exit 0; all existing S1–S17 gates plus S18 visual/workbench/interaction gates PASS.

- [ ] **Step 5: Update documentation with measured evidence**

Record exact screenshot paths, mutation count, real 1000-node frame results, and the final defaults. Do not claim completion before the commands above exit successfully.

- [ ] **Step 6: Commit**

```bash
git add package.json README.md docs/m1-plan.md docs/assets/s18-graph-*.png scripts/capture-s17-graph.mjs scripts/verify-s17-graph-performance.mjs scripts/mutate-s18-graph-ux.mjs
git commit -m "test(graph): prove relationship graph ux polish"
```

## Final review checklist

- The graph query, locked-entry privacy, IPC contracts, and database schema are unchanged.
- Unknown old preferences migrate to deterministic defaults.
- All renderers share the same style/contrast semantics without sharing spatial coordinates.
- Compact visuals do not reduce hit reliability.
- Session positions never produce database writes; explicit pins still do.
- Canvas and DOM labels are mutually exclusive visually but accessibility remains continuous.
- The top bar is compact at common widths and the workbench is keyboard-operable.
- Real screenshots, performance data, cleanup evidence, and mutations support completion claims.
