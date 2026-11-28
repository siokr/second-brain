# Relationship Graph Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the static card tree with a theme-aware 3D force-directed explorer, a complete 2D fallback, and four deterministic structural layouts.

**Architecture:** Main process builds a renderer-neutral graph model and persists only explicit UI state such as pinned coordinates and pinned entry expansion. Renderer adapters consume the same model for Three.js 3D, Canvas 2D, and SVG structural layouts. Capability detection chooses 3D or 2D without changing graph semantics.

**Tech Stack:** Electron 45, Vue 3, TypeScript, SQLite migration, Three.js, d3-force-3d, Canvas 2D, SVG, existing CDP verification.

---

## File map

- Create `main/graph/view-model.ts`: role / branch / entry nodes and semantic edges without coordinates.
- Create `main/graph/preferences.ts`: graph position and fixed-expansion persistence.
- Modify `main/graph/index.ts`: assemble filtered graph data and locked placeholders.
- Preserve `main/graph/layout.ts`: current deterministic tree logic until structural adapters replace it.
- Modify `main/db/migrations.ts`: add `graph_node_position` and `graph_expansion` tables.
- Modify `main/repos/index.ts`: expose graph preference repository.
- Modify `main/ipc/graph.ts`, `preload/index.ts`, `shared/ipc.ts`: query and mutation IPC.
- Create `renderer/src/graph/types.ts`: renderer state and layout mode types.
- Create `renderer/src/graph/useGraphState.ts`: range, mode, filters, camera, selection, expansion.
- Create `renderer/src/graph/ForceGraph2D.vue`: Canvas fallback.
- Create `renderer/src/graph/ForceGraph3D.vue`: Three.js renderer and interaction.
- Create `renderer/src/graph/StructureGraph.vue`: vertical, horizontal, radial, mind-map SVG layouts.
- Create `renderer/src/graph/GraphInspector.vue`: node and edge read-only inspector.
- Rewrite `renderer/src/components/GraphPanel.vue`: toolbar and renderer orchestration only.
- Create `scripts/verify-s17-graph-data.ts`: migration, repository, privacy, and model tests.
- Create `scripts/verify-s17-graph-ui.mjs`: Electron interaction and fallback tests.
- Create `scripts/mutate-s17-graph.mjs`: mutation proof.
- Modify `package.json` and lockfile: dependencies and scripts.

### Task 1: Prove the 3D stack in a disposable prototype

**Files:**
- Create: `scripts/prototypes/s17-force-graph.mjs`
- Create: `scripts/verify-s17-graph-stack.mjs`
- Modify: `package.json`
- Modify: `package-lock.json`

- [ ] **Step 1: Install the candidate stack**

Run: `npm install three d3-force-3d && npm install -D @types/three`

Expected: lockfile records the exact resolved versions; `npm audit` output is recorded in the task notes.

- [ ] **Step 2: Write a failing Electron capability probe**

The probe must create a hidden BrowserWindow and return:

```ts
interface GraphStackProbe {
  webgl: boolean
  renderedPixels: number
  pickedNode: string | null
  dragMovedNode: boolean
  contextLostHandled: boolean
}
```

Assert WebGL renders a 100-node / 180-edge scene, raycasting picks a known node, drag changes its coordinate, and forced context loss invokes fallback handling.

- [ ] **Step 3: Run and prove the probe fails before the prototype exists**

Run: `node scripts/verify-s17-graph-stack.mjs`

Expected: FAIL with missing prototype result.

- [ ] **Step 4: Implement the minimal prototype**

Use `THREE.WebGLRenderer`, `THREE.PerspectiveCamera`, `THREE.Raycaster`, instanced or shared node geometry, line segments, and `forceSimulation(...).force('link', forceLink(...)).force('charge', forceManyBody())`. Stop the simulation after alpha falls below the configured threshold.

- [ ] **Step 5: Run the probe on normal and forced-fallback paths**

Run: `node scripts/verify-s17-graph-stack.mjs`

Expected: PASS and print WebGL renderer, frame time, memory estimate, pick result, and fallback result.

- [ ] **Step 6: Commit the measured stack**

```bash
git add package.json package-lock.json scripts/prototypes/s17-force-graph.mjs scripts/verify-s17-graph-stack.mjs
git commit -m "chore(s17): validate force graph rendering stack"
```

### Task 2: Add graph preference migration and repository

**Files:**
- Modify: `main/db/migrations.ts`
- Create: `main/repos/graph-preferences.ts`
- Modify: `main/repos/index.ts`
- Test: `scripts/verify-s17-graph-data.ts`

- [ ] **Step 1: Write failing migration and repository tests**

Verify schema v4 creates both tables, re-open is idempotent, positions upsert by scope / layout / node, clearing one scope does not clear another, and fixed expansion survives restart.

```ts
equal(reopened.repos.graphPreferences.listPositions('role:r1', 'force-3d'), [
  { nodeId: 'b1', x: 1, y: 2, z: 3, fixed: true }
])
equal(reopened.repos.graphPreferences.listExpanded('role:r1'), ['b1'])
equal(JSON.parse(renderJson(buildExportJson(reopened.repos))).graphPositions, undefined)
```

- [ ] **Step 2: Run and prove schema v3 lacks the tables**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js --case preferences`

Expected: FAIL with `no such table: graph_node_position`.

- [ ] **Step 3: Add migration v4**

```sql
CREATE TABLE graph_node_position (
  scope_key TEXT NOT NULL,
  layout_key TEXT NOT NULL,
  node_id TEXT NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  z REAL NOT NULL,
  fixed INTEGER NOT NULL CHECK (fixed IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope_key, layout_key, node_id)
);
CREATE TABLE graph_expansion (
  scope_key TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branch(id) ON DELETE CASCADE,
  pinned INTEGER NOT NULL CHECK (pinned IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (scope_key, branch_id)
);
```

- [ ] **Step 4: Implement explicit repository methods**

```ts
export interface GraphPreferencesRepository {
  listPositions(scopeKey: string, layoutKey: 'force-3d'): GraphPosition[]
  upsertPosition(input: GraphPositionInput): void
  deletePosition(scopeKey: string, layoutKey: 'force-3d', nodeId: string): boolean
  clearPositions(scopeKey: string, layoutKey: 'force-3d'): number
  listExpanded(scopeKey: string): string[]
  setExpanded(scopeKey: string, branchId: string, pinned: boolean): void
}
```

Use prepared statements and transactions; never write temporary drag positions unless `fixed` is true.

- [ ] **Step 5: Run migration, backup, and reopen tests**

Run: `npm run verify:s1 && npm run verify:s10 && tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js`

Expected: all exit 0; backup restore includes both new tables; ordinary JSON export contains no graph positions or expansion preferences.

- [x] **Step 6: Commit**

```bash
git add main/db/migrations.ts main/repos/graph-preferences.ts main/repos/index.ts scripts/verify-s17-graph-data.ts
git commit -m "feat(s17): persist graph positions and expansions"
```

### Task 3: Build one renderer-neutral graph model

**Files:**
- Create: `main/graph/view-model.ts`
- Modify: `main/graph/index.ts`
- Modify: `shared/ipc.ts`
- Test: `scripts/verify-s17-graph-data.ts`

- [ ] **Step 1: Write failing model and privacy tests**

Cover current-role and all-role scopes, collapsed and expanded entries, parent and reference edges, locked anonymous entry nodes, deleted targets, search text, counts, and one-hop / two-hop filtering.

```ts
assert(locked.nodes.some((node) => node.kind === 'entry' && node.label === null && node.locked))
assert(!JSON.stringify(locked).includes('加密标题'))
equal(twoHop.nodes.map((node) => node.id).sort(), ['branch:a', 'branch:b', 'entry:e1'])
```

- [ ] **Step 2: Run and prove the current branch-only layout fails**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js --case model`

Expected: FAIL because current `GraphNodeView` has precomputed 2D coordinates and no entry nodes.

- [ ] **Step 3: Define semantic types**

```ts
export type GraphNodeKind = 'role' | 'branch' | 'entry'
export interface GraphViewNode {
  id: string
  kind: GraphNodeKind
  label: string | null
  roleId: string
  parentId: string | null
  locked: boolean
  entryCount: number
  referenceCount: number
}
export interface GraphViewEdge {
  id: string
  kind: 'parent' | 'reference'
  source: string
  target: string
  weight: number | null
  note: string | null
  entryId: string | null
}
```

`buildGraphView()` accepts scope, expanded branches, relation visibility, query, and hop focus. It returns no coordinates.

- [ ] **Step 4: Keep legacy S12 layout through an adapter**

Convert semantic role / branch nodes back into the current `layoutGraph()` input for existing S12 tests until Task 7 replaces structural rendering. Do not duplicate privacy rules in the adapter.

- [ ] **Step 5: Run model and S12 regressions**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js && npm run verify:s12`

Expected: new data cases PASS; S12 99 assertions PASS.

- [ ] **Step 6: Commit**

```bash
git add main/graph/view-model.ts main/graph/index.ts shared/ipc.ts scripts/verify-s17-graph-data.ts
git commit -m "refactor(s17): separate graph semantics from layout"
```

### Task 4: Expose graph query and preference IPC

**Files:**
- Modify: `main/ipc/graph.ts`
- Modify: `preload/index.ts`
- Modify: `shared/ipc.ts`
- Test: `scripts/verify-s17-graph-data.ts`

- [ ] **Step 1: Add failing IPC contract tests**

Exercise query, fixed position upsert, clear positions with confirmation token handled in renderer, and pinned expansion. Reject unknown node IDs, non-finite coordinates, invalid scope keys, and writes to structural layout keys.

- [ ] **Step 2: Run and prove handlers are missing**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js --case ipc`

Expected: FAIL because only `graphLayout()` exists.

- [ ] **Step 3: Add narrow IPC contracts**

```ts
graphQuery(input: GraphQuery): Promise<GraphQueryOutcome>
graphSavePosition(input: GraphPositionInput): Promise<GraphWriteOutcome>
graphClearPositions(input: { scopeKey: string }): Promise<GraphWriteOutcome>
graphSetExpanded(input: { scopeKey: string; branchId: string; pinned: boolean }): Promise<GraphWriteOutcome>
```

Validate every input in main process. Preserve the existing `graphLayout()` bridge until the new panel is complete.

- [ ] **Step 4: Run IPC and full data tests**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js && npm run verify:s12`

Expected: all exit 0.

- [ ] **Step 5: Commit**

```bash
git add main/ipc/graph.ts preload/index.ts shared/ipc.ts scripts/verify-s17-graph-data.ts
git commit -m "feat(s17): expose graph query and layout preferences"
```

### Task 5: Implement the 2D force fallback first

**Files:**
- Create: `renderer/src/graph/types.ts`
- Create: `renderer/src/graph/useGraphState.ts`
- Create: `renderer/src/graph/ForceGraph2D.vue`
- Create: `renderer/src/graph/GraphInspector.vue`
- Rewrite: `renderer/src/components/GraphPanel.vue`
- Test: `scripts/verify-s17-graph-ui.mjs`

- [ ] **Step 1: Write failing 2D interaction tests**

Force WebGL unavailable. Assert the panel reports 2D fallback, renders role / branch points and semantic lines, supports pan / zoom / drag, selects nodes and edges, opens inspector, expands entries, searches, filters, and preserves locked anonymity.

- [ ] **Step 2: Run and prove the current SVG panel fails**

Run: `npm run build && node scripts/verify-s17-graph-ui.mjs --renderer 2d`

Expected: FAIL because no fallback status, entry expansion, edge inspector, or force interaction exists.

- [ ] **Step 3: Implement `useGraphState` as the single UI state owner**

```ts
export type GraphMode = 'force' | 'tree-vertical' | 'tree-horizontal' | 'radial' | 'mind-map'
export type GraphSizeMode = 'uniform' | 'entries' | 'references'

export interface GraphUiState {
  mode: GraphMode
  scope: string
  selected: { kind: 'node' | 'edge'; id: string } | null
  query: string
  hops: 0 | 1 | 2
  showParentEdges: boolean
  showReferenceEdges: boolean
  sizeMode: GraphSizeMode
  sizePreset: 'compact' | 'standard' | 'prominent'
}
```

Persist last mode, scope, per-mode camera, size settings, and renderer preference in `lib/storage`; business positions stay in SQLite.

- [ ] **Step 4: Render 2D Canvas and inspector**

Use Canvas for nodes and edges, DOM overlay for progressively visible labels, a spatial index or reverse paint-order hit test, and the shared state for selection. Inspector remains read-only and emits `open-branch` / `open-entry` to `App.vue`.

- [ ] **Step 5: Run 2D UI and privacy tests**

Run: `npm run build && node scripts/verify-s17-graph-ui.mjs --renderer 2d && npm run verify:s12`

Expected: 2D cases PASS; S12 remains green.

- [ ] **Step 6: Commit**

```bash
git add renderer/src/graph renderer/src/components/GraphPanel.vue scripts/verify-s17-graph-ui.mjs
git commit -m "feat(s17): add interactive 2d graph fallback"
```

### Task 6: Add the 3D force renderer

**Files:**
- Create: `renderer/src/graph/ForceGraph3D.vue`
- Modify: `renderer/src/components/GraphPanel.vue`
- Modify: `renderer/src/graph/useGraphState.ts`
- Test: `scripts/verify-s17-graph-ui.mjs`

- [ ] **Step 1: Write failing 3D capability and interaction tests**

Assert first launch selects force mode, background drag rotates camera, node drag moves without rotating, wheel zooms, Shift-drag pans, click selects, double-click emits open, simulation settles, pin writes once, relayout preserves pinned nodes, and clear-fixed requires confirmation.

- [ ] **Step 2: Run and prove 3D renderer is absent**

Run: `npm run build && node scripts/verify-s17-graph-ui.mjs --renderer 3d`

Expected: FAIL because `[data-test="force-graph-3d"]` does not exist.

- [ ] **Step 3: Implement Three.js lifecycle and picking**

Create renderer, camera, scene, shared geometries, materials, lines, labels, raycaster, and animation loop in `onMounted`; dispose geometries, materials, renderer, listeners, and RAF in `onBeforeUnmount`. Stop RAF when simulation and camera are idle.

- [ ] **Step 4: Implement explicit pin semantics**

Dragging only changes the current simulation position. Inspector “固定位置” calls `graphSavePosition`; “取消固定” removes that node position; “重新布局” reloads fixed coordinates before restarting the remaining simulation; “清除固定位置” calls the clear IPC only after confirmation.

- [ ] **Step 5: Run 3D, 2D fallback, and leak checks**

Run: `npm run build && node scripts/verify-s17-graph-ui.mjs --renderer 3d && node scripts/verify-s17-graph-ui.mjs --renderer 2d`

Expected: both renderers PASS; repeated mount / unmount leaves zero active RAF loops and zero extra WebGL contexts.

- [ ] **Step 6: Commit**

```bash
git add renderer/src/graph/ForceGraph3D.vue renderer/src/graph/useGraphState.ts renderer/src/components/GraphPanel.vue scripts/verify-s17-graph-ui.mjs
git commit -m "feat(s17): add 3d force graph explorer"
```

### Task 7: Add four deterministic structural layouts

**Files:**
- Create: `main/graph/structure-layouts.ts`
- Create: `renderer/src/graph/StructureGraph.vue`
- Modify: `renderer/src/components/GraphPanel.vue`
- Test: `scripts/verify-s17-graph-data.ts`
- Test: `scripts/verify-s17-graph-ui.mjs`

- [ ] **Step 1: Write failing deterministic layout tests**

For vertical, horizontal, radial, and mind-map layouts, verify identical input gives identical output, nodes do not overlap, every visible parent edge connects, all coordinates are finite, and 3D fixed positions are ignored.

- [ ] **Step 2: Run and prove the four layouts are missing**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js --case structures`

Expected: FAIL because `layoutStructure()` does not exist.

- [ ] **Step 3: Implement pure layout functions**

```ts
export type StructureLayout = 'tree-vertical' | 'tree-horizontal' | 'radial' | 'mind-map'
export interface PositionedGraph { nodes: PositionedNode[]; edges: GraphViewEdge[]; bounds: GraphBounds }
export function layoutStructure(model: GraphView, layout: StructureLayout): PositionedGraph
```

Vertical and horizontal share one layered-tree core with axis swapping. Radial assigns angle by leaf span and radius by depth. Mind-map splits first-level children into stable left / right groups and lays each side as a mirrored horizontal tree.

- [ ] **Step 4: Render structure layouts with the shared inspector**

`StructureGraph.vue` renders SVG points and semantic edges, uses the same progressive labels and selection state, supports pan / zoom / fit-all, and never writes pinned coordinates.

- [ ] **Step 5: Run data and UI tests**

Run: `tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js && npm run build && node scripts/verify-s17-graph-ui.mjs --renderer structures`

Expected: all four layouts PASS determinism, overlap, selection, and theme checks.

- [ ] **Step 6: Commit**

```bash
git add main/graph/structure-layouts.ts renderer/src/graph/StructureGraph.vue renderer/src/components/GraphPanel.vue scripts/verify-s17-graph-data.ts scripts/verify-s17-graph-ui.mjs
git commit -m "feat(s17): add structural graph layouts"
```

### Task 8: Prove degradation, performance, and final integration ✅

> 2026-11-28 Windows / Electron 回归线（仅代表当前机器）：18 个真实产品 renderer fixture 覆盖 100 / 500 / 1000 节点；均为多层 parent 树 + reference 边，边数 `N - 1 + floor(N / 2)`，硬断端点、画面和交互变化。2D / 3D 的 p50 / p95 / max 来自包装产品 `tick` RAF callback 的执行时长；SVG 明确为同步渲染；内存为隔离 Chromium renderer private bytes。1000 节点 / 1499 边时，2D ready / idle 173.7 / 1369.7ms、帧 8.8 / 11.0 / 13.1ms、内存 78,794,752 bytes；3D 为 825.2 / 902.4ms、210.7 / 216.5 / 251.8ms、100,032,512 bytes；四 SVG ready 255.4–290.9ms、interaction 7.0–7.3ms、内存 125,165,568–130,760,704 bytes。1001 节点降级仍保留 mode。四结构图 77,669 bytes，每格选中“性能夹具节点 4”并显示 inspector。

**Files:**
- Create: `scripts/mutate-s17-graph.mjs`
- Modify: `scripts/verify-s17-graph-ui.mjs`
- Modify: `package.json`
- Create: `docs/assets/s17-graph-force-paper.png`
- Create: `docs/assets/s17-graph-force-dark.png`
- Create: `docs/assets/s17-graph-structures.png`

- [x] **Step 1: Add measured performance fixtures**

Generate deterministic 100 / 500 / 1000-node graphs. Record initialization time, settled time, interaction latency, memory, and frame duration. Encode the largest passing fixture as the initial safety threshold; above it, assert labels / effects reduce before prompting the user.

Add these scripts to `package.json`:

```json
"verify:s17:graph-data": "tsc -p tsconfig.verify.json && node out/verify/scripts/verify-s17-graph-data.js",
"verify:s17:graph-ui": "npm run build && node scripts/verify-s17-graph-ui.mjs",
"mutate:s17:graph": "node scripts/mutate-s17-graph.mjs"
```

- [x] **Step 2: Add eight mutations**

Mutate: leak locked title; save every drag as fixed; clear pins during relayout; keep simulation moving; disable 2D fallback; reuse 3D coordinates in structure mode; show all labels at far zoom; auto-switch mode above threshold. Each matching assertion must fail.

- [x] **Step 3: Run mutation proof**

Run: `npm run mutate:s17:graph`

Expected: `11/11 变异变红并恢复`（8 安全 + 3 性能）。

- [x] **Step 4: Run complete verification**

Run: `npm run verify && npm run build && npm run verify:s12 && npm run verify:s17:graph-data && npm run verify:s17:graph-ui`

Expected: every command exits 0; renderer has no `console.error`; forced WebGL failure remains usable.

- [x] **Step 5: Capture three real screenshots**

Capture paper 3D, neutral-dark 3D, and the four structure layouts. Screenshots must show small nodes, progressive labels, a selected node inspector, and no card-shaped graph nodes. Keep each PNG under 100KB.

- [ ] **Step 6: Commit**

```bash
git add package.json scripts/mutate-s17-graph.mjs scripts/verify-s17-graph-ui.mjs docs/assets/s17-graph-force-paper.png docs/assets/s17-graph-force-dark.png docs/assets/s17-graph-structures.png
git commit -m "test(s17): prove graph safety and degradation"
```
