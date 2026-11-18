# Editor Controls Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the raised editor tabs and intrusive metadata row with a flat tab strip, responsive actions, and a pinnable property inspector while fixing blank template icon buttons.

**Architecture:** Keep draft ownership in `useEditorTabs` and `useDraftProperties`; the new UI only changes presentation and inspector routing. A single inspector shell owns property, attachment, and reference tabs. Responsive behavior is CSS-driven, while the pinned preference stays in renderer-local storage.

**Tech Stack:** Vue 3 Composition API, TypeScript, scoped CSS, existing `NavIcon`, Electron CDP UI verification.

---

## File map

- Create `renderer/src/components/EditorInspector.vue`: single inspector shell with property / attachment / reference tabs.
- Create `renderer/src/components/EntryProperties.vue`: reusable property form used by popover and inspector.
- Create `renderer/src/components/EditorPropertiesPopover.vue`: quick property overlay with “pin to sidebar”.
- Modify `renderer/src/components/EntryEditor.vue`: flat header, summary, responsive actions, property trigger.
- Modify `renderer/src/components/EditorTabs.vue`: flat tabs, active auto-scroll, all-tabs menu.
- Modify `renderer/src/components/EntryList.vue`: responsive primary / overflow actions.
- Modify `renderer/src/components/TemplateModal.vue`: import `NavIcon`, use close and trash icons.
- Modify `renderer/src/App.vue`: inspector tab state and property draft wiring.
- Modify `renderer/src/lib/nav.ts` and `renderer/src/components/NavIcon.vue`: add any missing `tabs`, `pin`, and `unpin` icons.
- Modify `renderer/src/styles/base.css`: shared flat toolbar and inspector tokens.
- Create `scripts/verify-s17-controls.mjs`: Electron UI acceptance.
- Create `scripts/mutate-s17-controls.mjs`: prove critical assertions turn red.
- Modify `package.json`: add S17 control verification commands.

### Task 1: Restore template icon semantics

**Files:**
- Modify: `renderer/src/components/TemplateModal.vue`
- Modify: `renderer/src/lib/nav.ts`
- Modify: `renderer/src/components/NavIcon.vue`
- Test: `scripts/verify-s17-controls.mjs`

- [ ] **Step 1: Write the failing UI assertion**

Add a TemplateModal scenario that opens the modal and evaluates:

```js
check('模板关闭和字段删除按钮可见且有名称', await evaluate(`(() => {
  const close = document.querySelector('[data-test="template-close"]')
  const remove = document.querySelector('[data-test="template-field-remove"]')
  return Boolean(close?.querySelector('svg') && remove?.querySelector('svg') &&
    close.getAttribute('aria-label') === '关闭模板' &&
    remove.getAttribute('aria-label') === '删除字段')
})()`))
```

- [ ] **Step 2: Run the assertion and prove it fails**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case template-icons`

Expected: FAIL because `TemplateModal.vue` uses `NavIcon` without importing it and the field action uses the close glyph.

- [ ] **Step 3: Import and render the correct icons**

Add:

```ts
import NavIcon from './NavIcon.vue'
```

Use:

```vue
<button data-test="template-close" class="ctl-btn x" aria-label="关闭模板" title="关闭模板" @click="emit('close')">
  <NavIcon name="close" :size="13" />
</button>
<button data-test="template-field-remove" class="ctl-btn x danger-icon" aria-label="删除字段" title="删除字段" @click="removeRow(index)">
  <NavIcon name="trash" :size="12" />
</button>
```

- [ ] **Step 4: Run the focused test and layout guard**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case template-icons && npm run check:layout`

Expected: template icon case PASS; layout guard PASS.

- [ ] **Step 5: Commit**

```bash
git add renderer/src/components/TemplateModal.vue renderer/src/lib/nav.ts renderer/src/components/NavIcon.vue scripts/verify-s17-controls.mjs
git commit -m "fix(s17): restore template action icons"
```

### Task 2: Extract a reusable property form

**Files:**
- Create: `renderer/src/components/EntryProperties.vue`
- Modify: `renderer/src/components/EntryEditor.vue`
- Test: `scripts/verify-s17-controls.mjs`

- [ ] **Step 1: Add a failing property parity test**

Open an existing entry, change role, branch, template, security, and a template field through the new property surface, then assert the active tab remains dirty and each value survives a tab switch.

```js
check('属性表单修改进入当前标签草稿', state.dirty === true &&
  state.branch === '游玩记录' && state.security === 'public' &&
  state.template === '抽卡记录' && state.fieldValue === '60')
```

- [ ] **Step 2: Run and prove the new surface is absent**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case property-form`

Expected: FAIL because `[data-test="entry-properties-form"]` does not exist.

- [ ] **Step 3: Move the existing controls into `EntryProperties.vue`**

Define props and events without owning draft state:

```ts
const props = defineProps<{
  security: SecurityLevel
  roleIds: string[]
  templateId: string
  fields: Record<string, FieldValue>
  templates: Template[]
  roles: Role[]
  activeTemplate: Template | null
  branchName: string
}>()

const emit = defineEmits<{
  (event: 'security-change', value: SecurityLevel): void
  (event: 'template-change', value: string): void
  (event: 'role-toggle', payload: { roleId: string; on: boolean }): void
  (event: 'field-update', payload: { key: string; value: FieldValue }): void
  (event: 'open-branch-picker'): void
}>()
```

Render the branch picker, roles, `SelectField` controls, and `FieldTable` under `data-test="entry-properties-form"`.

- [ ] **Step 4: Run state and S16 regression tests**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case property-form && npm run verify:s16:state`

Expected: S17 case PASS; S16 state 37/37.

- [ ] **Step 5: Commit**

```bash
git add renderer/src/components/EntryProperties.vue renderer/src/components/EntryEditor.vue scripts/verify-s17-controls.mjs
git commit -m "refactor(s17): extract editor property form"
```

### Task 3: Add popover and pinnable inspector

**Files:**
- Create: `renderer/src/components/EditorPropertiesPopover.vue`
- Create: `renderer/src/components/EditorInspector.vue`
- Modify: `renderer/src/App.vue`
- Modify: `renderer/src/components/EntryEditor.vue`
- Modify: `renderer/src/components/DetailPane.vue`
- Test: `scripts/verify-s17-controls.mjs`

- [ ] **Step 1: Write failing popover / pin / narrow-window assertions**

Verify: property trigger opens popover; pin replaces it with the single inspector; inspector tabs are property / attachment / reference; unpin restores popover preference; at 880px the inspector closes temporarily without overwriting preference.

```js
check('属性浮层可固定为单列检查器', result.popoverOpened && result.pinned &&
  result.inspectorCount === 1 && result.tabs.join(',') === '属性,附件,引用')
check('窄窗口临时使用浮层且保留固定偏好', result.narrowUsesPopover && result.storedPinned === 'true')
```

- [ ] **Step 2: Run and prove the interaction fails**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case property-surfaces`

Expected: FAIL because the current editor only toggles the inline `.ed-meta` row.

- [ ] **Step 3: Introduce one inspector state machine in `App.vue`**

Use:

```ts
type InspectorTab = 'properties' | 'attachments' | 'references'
const inspectorTab = ref<InspectorTab>('properties')
const propertiesPinned = ref(readBool('second-brain:properties-pinned', false))
const propertiesPopoverOpen = ref(false)

function openProperties(): void {
  if (propertiesPinned.value && !narrowViewport.value) {
    inspectorTab.value = 'properties'
    inspectorOpen.value = true
  } else {
    propertiesPopoverOpen.value = true
  }
}
```

`EditorInspector.vue` renders one inspector column and switches the three tab bodies. Reuse `DetailPane` content for attachment and reference tabs rather than mounting a second column.

- [ ] **Step 4: Run focused, inspector, and state tests**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case property-surfaces && npm run verify:s46:ui && npm run verify:s16:state`

Expected: S17 case PASS; S4.6 inspector checks PASS; S16 state 37/37.

- [ ] **Step 5: Commit**

```bash
git add renderer/src/App.vue renderer/src/components/EntryEditor.vue renderer/src/components/EditorInspector.vue renderer/src/components/EditorPropertiesPopover.vue renderer/src/components/DetailPane.vue scripts/verify-s17-controls.mjs
git commit -m "feat(s17): add pinnable editor properties"
```

### Task 4: Flatten tabs and add all-tabs navigation

**Files:**
- Modify: `renderer/src/components/EditorTabs.vue`
- Modify: `renderer/src/lib/nav.ts`
- Modify: `renderer/src/components/NavIcon.vue`
- Test: `scripts/verify-s17-controls.mjs`

- [ ] **Step 1: Write failing tab behavior assertions**

Create enough tabs to overflow. Assert active underline, close visibility only on active / hover, dirty dot priority, active auto-scroll, and all-tabs menu activation.

```js
check('扁平标签支持溢出导航', result.noRaisedBorder && result.activeUnderline &&
  result.activeVisible && result.allTabsCount === 8 && result.dirtyMarkerVisible)
```

- [ ] **Step 2: Run and prove current raised tabs fail**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case editor-tabs`

Expected: FAIL because current `.tab` has a full border, raised background, and no all-tabs menu.

- [ ] **Step 3: Implement the flat strip**

Add a `tabsEl` ref and watcher:

```ts
watch(() => props.activeId, async () => {
  await nextTick()
  tabsEl.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
})
```

Render an all-tabs trigger after the scroll area and a keyboard menu listing every tab. CSS removes the full tab border and uses `box-shadow: inset 0 -2px 0 var(--accent)` only on `.tab.on`.

- [ ] **Step 4: Run focused and editor regressions**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case editor-tabs && npm run verify:s16:editor && npm run verify:s16:state`

Expected: S17 case PASS; editor 25/25; state 37/37.

- [ ] **Step 5: Commit**

```bash
git add renderer/src/components/EditorTabs.vue renderer/src/lib/nav.ts renderer/src/components/NavIcon.vue scripts/verify-s17-controls.mjs
git commit -m "feat(s17): flatten editor tabs and add tab list"
```

### Task 5: Unify top and list actions responsively

**Files:**
- Modify: `renderer/src/components/EntryEditor.vue`
- Modify: `renderer/src/components/EntryList.vue`
- Modify: `renderer/src/styles/base.css`
- Test: `scripts/verify-s17-controls.mjs`

- [ ] **Step 1: Add failing wide / medium / narrow assertions**

At 1280px expect three list actions. At 960px expect import and AI in an accessible overflow menu and a text “新建” button. Verify the editor more trigger sits in the same action group as edit / preview / inspector.

```js
check('列表操作按宽度收纳且保留文字新建', wide.actions === 3 &&
  medium.visibleNew === '新建' && medium.overflowItems.join(',') === '导入,AI 提取')
```

- [ ] **Step 2: Run and prove responsive behavior fails**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case responsive-actions`

Expected: FAIL because all three EntryList buttons remain visible and editor more is visually isolated.

- [ ] **Step 3: Implement shared flat toolbar classes**

Add `.flat-toolbar`, `.flat-action`, and `.flat-overflow` to `base.css`; keep Save as `.btn-primary`. Use a CSS container query on the list header to hide secondary actions and show the overflow trigger below the measured breakpoint. Every menu item contains `NavIcon` plus text.

- [ ] **Step 4: Run S17 and existing control verification**

Run: `npm run build && node scripts/verify-s17-controls.mjs --case responsive-actions && npm run verify:s16:controls && npm run check:layout`

Expected: S17 case PASS; controls 39/39; layout 11/11.

- [ ] **Step 5: Commit**

```bash
git add renderer/src/components/EntryEditor.vue renderer/src/components/EntryList.vue renderer/src/styles/base.css scripts/verify-s17-controls.mjs
git commit -m "refactor(s17): unify responsive editor actions"
```

### Task 6: Add mutation proof and final visual evidence

**Files:**
- Create: `scripts/mutate-s17-controls.mjs`
- Modify: `package.json`
- Create: `docs/assets/s17-controls-paper.png`
- Create: `docs/assets/s17-controls-dark.png`

- [ ] **Step 1: Add five mutations**

Mutate: remove `NavIcon` import; restore raised tab border; disable property pin persistence; make narrow mode overwrite preference; keep all list actions visible at 960px. Each mutation must make the matching S17 assertion fail.

Add these scripts to `package.json`:

```json
"verify:s17:controls": "npm run build && node scripts/verify-s17-controls.mjs",
"mutate:s17:controls": "node scripts/mutate-s17-controls.mjs"
```

- [ ] **Step 2: Run mutation proof**

Run: `npm run mutate:s17:controls`

Expected: `5/5 条变异如期变红，源码恢复后通过`.

- [ ] **Step 3: Run full verification**

Run: `npm run verify && npm run build && npm run verify:s46:ui && npm run verify:s14b:ui && npm run verify:s16:editor && npm run verify:s16:state && npm run verify:s16:controls && npm run verify:s17:controls`

Expected: every command exits 0; no renderer `console.error`.

- [ ] **Step 4: Capture paper and neutral-dark screenshots**

Capture the editor with multiple tabs, property popover, pinned inspector, template modal, and responsive list toolbar. Save each PNG under 100KB.

- [ ] **Step 5: Commit**

```bash
git add package.json scripts/mutate-s17-controls.mjs docs/assets/s17-controls-paper.png docs/assets/s17-controls-dark.png
git commit -m "test(s17): prove editor control regressions"
```
