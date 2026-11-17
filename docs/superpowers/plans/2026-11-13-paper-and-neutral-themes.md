# Paper and Neutral Dark Themes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make neutral paper white the default, offer one neutral dark alternative, and hide the three superseded theme choices without deleting their migration support.

**Architecture:** Separate themes that may be loaded from themes that are offered in Settings. Map stored `warm`, `cool`, and `forest` preferences to paper once, while keeping their keys readable for compatibility. Derive all semantic tokens from the same four-color function and remove hard-coded warm hover colors.

**Tech Stack:** TypeScript theme tokens, CSS custom properties, Vue Settings panel, CDP contrast/theme tests.

---

## File map

- Modify `renderer/src/lib/themes.ts`: paper/default, neutral dark, visible list, legacy mapping.
- Modify `renderer/src/composables/useTheme.ts`: migrate stored legacy choices.
- Modify `renderer/src/components/SettingsPanel.vue`: render only visible themes.
- Modify `renderer/src/styles/base.css`: neutral fallback tokens and tokenized primary hover.
- Modify `scripts/verify-s14b-theme.mjs`; create `scripts/mutate-s16-theme.mjs`.

### Task 1: Define visible and compatible theme sets

- [ ] **Step 1: Write failing assertions**

Update the theme verifier to require `paper` on first launch, exactly two Settings cards (`paper`, `neutral-dark`), and no warm/cool/forest card.

- [ ] **Step 2: Run red**

Run: `npm run build && npm run verify:s14b:ui`
Expected: FAIL because warm is default and four cards are visible.

- [ ] **Step 3: Refactor theme definitions**

Use:

```ts
export type ThemeKey = 'paper' | 'neutral-dark'
export type LegacyThemeKey = 'warm' | 'cool' | 'forest'
export const THEME_DEFAULT: ThemeKey = 'paper'
export const VISIBLE_THEMES: ThemeDef[] = [paperTheme, neutralDarkTheme]
const LEGACY_KEYS: LegacyThemeKey[] = ['warm', 'cool', 'forest']
```

Paper colors: base `#f2f3f5`, surface `#fbfbfc`, ink `#20242a`, accent `#506780`. Neutral dark: base `#111318`, surface `#181b21`, ink `#e4e7eb`, accent `#8298b0`.

Keep `isStoredThemeKey` able to recognize legacy keys. `normalizeThemeKey` returns paper for all legacy keys.

- [ ] **Step 4: Migrate startup state**

In `useTheme.ts`, read the stored string, normalize it, apply paper immediately, and overwrite storage once. Do not flash the old warm theme.

- [ ] **Step 5: Render visible choices only**

Change Settings to iterate `VISIBLE_THEMES` and update grid columns to two.

- [ ] **Step 6: Verify**

Run: `npm run build && npm run verify:s14b:ui`
Expected: paper default, two cards, switching both directions works.

### Task 2: Remove warm-only color leaks

- [ ] **Step 1: Add token assertions**

The verifier measures primary default/hover colors under both themes and asserts each derives from the active accent. Add a static search rejecting `#d8a657`, `#e3b768`, and `rgba(216, 166, 87` outside migration comments/test fixtures.

- [ ] **Step 2: Add hover tokens**

Return `--accent-hover` and `--on-accent` from `derive()`. Change `.btn-primary` and checked boxes to use them rather than warm constants. Replace `:root` fallbacks with paper values so the first frame matches the default.

- [ ] **Step 3: Verify contrast and no leaks**

Run: `npm run check:layout && npm run build && npm run verify:s14b:ui`
Expected: both themes meet existing readability assertions; no warm constants remain in rendered styles.

### Task 3: Mutation, full verification, screenshot

- [ ] **Step 1: Prove default-theme assertion red**

Mutation runner changes `THEME_DEFAULT` back to `neutral-dark`; verifier must fail first-launch paper.

- [ ] **Step 2: Prove color-leak assertion red**

Mutation runner hard-codes `#e3b768` into primary hover; static/UI verifier must fail.

- [ ] **Step 3: Restore and run all suites**

Run: `npm run mutate:s16:theme && npm run verify && npm run build && npm run verify:s46:ui && npm run verify:s14b:ui`
Expected: mutations red, restored green.

- [ ] **Step 4: Capture and commit after approval**

Save `docs/assets/s16-theme-paper.png` and `docs/assets/s16-theme-neutral-dark.png`, ask the user, then:

```bash
git add renderer/src/lib/themes.ts renderer/src/composables/useTheme.ts renderer/src/components/SettingsPanel.vue renderer/src/styles/base.css scripts/verify-s14b-theme.mjs scripts/mutate-s16-theme.mjs docs/assets/s16-theme-paper.png docs/assets/s16-theme-neutral-dark.png
git commit -m "feat(s16): 以纸白和中性暗色收敛主题"
```
