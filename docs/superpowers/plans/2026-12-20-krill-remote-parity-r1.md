# krill remote parity R1 (tablet layout and missing phone features) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use krill comfortably on an iPad held upright too, and use file browsing, all of Git and split terminals on the phone.

**Architecture:** `App` docks the side panels or opens them as drawers depending on the width. The phone screen reuses the desktop's `FilesPanel` and `GitPanel` by wrapping them in a full screen. The server and protocol do not change.

**Tech Stack:** TypeScript, React 19, xterm.js, vitest, Testing Library, Playwright

**Spec:** [remote parity design](../specs/2026-12-20-krill-remote-parity-design.md) sections 3, 5, 6, 8 (R1), 9

## Global Constraints

- Only `apps/web` and documents change.
- Widths: phone up to 640, both sides as drawers 641–899, only the right as a drawer 900–1159, desktop from 1160.
- The existing mockup coordinate tests at 1440×900 and 390×844 pass without changes.
- New touch targets are at least 44px. Texts go in both `ko.ts` and `en.ts`. Code comments in Korean.
- `pnpm check` passes before committing. Commit format `area(scope): Korean summary`.
- **Start condition:** PR #89 (`agent-status`) also changes `App.tsx`, `SessionScreen.tsx` and `SpacesScreen.tsx`. After #89 is merged into `main`, bring this branch up to date and start.

## Review Focus

1. The device is rotated with a drawer open and the width changes: no dark backdrop must remain and the panel must show in its place. → Task 1
2. A drawer is opened while viewing my browser tab in a narrow window on the Mac: the native page must not cover the drawer. → Task 1
3. The tab row is scrolled during a long press: the menu must not open. → Task 2
4. The on-screen keyboard opens: the last terminal line and the shortcut row must show above the keyboard, and the height must not be subtracted twice in a browser space. → Task 3
5. The split pane being viewed on the phone ends or closes: the remaining pane must show instead of an empty screen. → Task 5

## Files

| File | Responsibility |
| --- | --- |
| `src/chrome/panel-layout.ts` (new) | Width → panel layout |
| `src/chrome/SidePanel.tsx` (new) | Docks one panel or draws it as a drawer |
| `src/theme/long-press.ts` (new) | Long press |
| `src/theme/keyboard-inset.ts` (new) | Height covered by the keyboard (moved from `MobileSpacePane`) |
| `src/chrome/tab-menu.ts` (new) | Tab context menu items (moved from `App.tsx`) |
| `src/mobile/PanelScreen.tsx` (new) | Full-screen phone frame for the file and Git panels |

All paths are under `apps/web/`.

---

### Task 1: Panel layout by width

**Files:** Create `src/chrome/panel-layout.ts`, `src/chrome/SidePanel.tsx`, `test/panel-layout.test.tsx` · Modify `src/App.tsx`, `src/chrome/Header.tsx`, `src/theme/icons.tsx`, `src/i18n/{ko,en}.ts`

**Interfaces (Produces):**

```ts
export type PanelLayout = { left: 'docked' | 'drawer'; right: 'docked' | 'drawer' }
export function panelLayoutFor(width: number): PanelLayout
export function usePanelLayout(): PanelLayout            // listens to window resize
export function SidePanel(p: {
  side: 'left' | 'right'; mode: 'docked' | 'drawer'; open: boolean
  label: string; onClose(): void; children: ReactNode
}): ReactNode
// Props added to Header. Without them there is no button.
onLeft?(): void; onRight?(): void
```

- [ ] **Step 1: Failing tests**

```tsx
test.each([
  [641, 'drawer', 'drawer'], [899, 'drawer', 'drawer'],
  [900, 'docked', 'drawer'], [1159, 'docked', 'drawer'],
  [1160, 'docked', 'docked'],
])('width %i', (w, left, right) => expect(panelLayoutFor(w)).toEqual({ left, right }))
```

Also write tests that draw `App` at 820 (change `window.innerWidth` and send `resize`).
  - `a drawer starts closed and opens with the header button`: no `role=dialog` at first → pressing `Open left panel` gives a dialog named `Left panel`
  - `closes on opening a session, terminal or file, and stays on expanding a folder`
  - `closes with a press outside and Escape`
  - `when it changes to 1440 while open, the dialog and backdrop disappear and the panel shows`
  - `useCovered is true when a drawer is open`

- [ ] **Step 2:** `pnpm --filter @krill/web test panel-layout` → fails because the module is missing
- [ ] **Step 3: Implement.** With `docked` it gives the current `<aside data-region>` shape and size unchanged. With `drawer` it is drawn only when open and has `role="dialog"`, so that `useCovered` detaches the native page. The width is 300 on the left and `min(380px, 88vw)` on the right. Texts (Korean and English in the i18n files): `Open left panel`, `Open right panel`, `Left panel`, `Right panel`. The header button is 44×44.
- [ ] **Step 4:** The same tests and `pnpm --filter @krill/web e2e chrome.spec.ts` pass (no change in the 1440 coordinates)
- [ ] **Step 5:** `pnpm check`, commit `web(chrome): open the side panels as drawers on narrow screens`

### Task 2: Tab menu and splits by finger

**Files:** Create `src/theme/long-press.ts`, `test/long-press.test.tsx` · Modify `src/chrome/TabRow.tsx`, `src/terminal/SplitView.tsx`, `src/theme/tokens.css`, `test/SplitView.test.tsx`

**Interfaces (Produces):**

```ts
/** onLong after a 500ms touch press. Stops on moving more than 10px or on cancel. Ignores the mouse. */
export function useLongPress(onLong: (x: number, y: number) => void): {
  onPointerDown(e: PointerEvent): void; onPointerMove(e: PointerEvent): void
  onPointerUp(e: PointerEvent): void; onPointerCancel(e: PointerEvent): void
  onClickCapture(e: MouseEvent): void   // blocks the one click after a long press
}
```

- [ ] **Step 1: Failing tests** (fake clock)
  - `calls once with the coordinates after a 500ms press`, `the click after release does not switch tabs`
  - `does not call after moving 11px`, `does not call on pointercancel`, `does not call for the mouse`
  - `SplitView`: change the existing drag tests to pointer events and keep the expected values (0.24, 0.76). Add `movement after pointercancel does not change the size`
- [ ] **Step 2:** `pnpm --filter @krill/web test long-press SplitView` → fails
- [ ] **Step 3: Implement.** `SplitView` uses pointer events and `touchAction: 'none'`, and the handle widens by 12px on both sides with `(pointer: coarse)`. Add `@media (hover: none) { .hover-plus { opacity: 1 } }` to `tokens.css`. Tabs get `-webkit-touch-callout: none` and `user-select: none`.
- [ ] **Step 4:** Tests pass
- [ ] **Step 5:** `pnpm check`, commit `web(chrome): operate the tab menu and split size by finger`

### Task 3: Safe areas, keyboard, shortcut row

**Files:** Create `src/theme/keyboard-inset.ts`, `test/keyboard-inset.test.tsx` · Modify `src/App.tsx`, `src/mobile/MobileApp.tsx`, `src/browser/MobileSpacePane.tsx`, `src/terminal/TerminalPane.tsx`, `src/main.tsx`

**Interfaces (Produces):**

```ts
export function useKeyboardInset(on?: boolean): number   // default true. The formula is that of the current MobileSpacePane
// Prop added to TerminalPane. The default is mobile
keys?: boolean
```

- [ ] **Step 1: Failing tests**
  - `when visualViewport shrinks by 300 the app root height shrinks by 300, and is restored when it returns` (for `App` and `MobileApp` each)
  - `the keyboard height is subtracted only once in a browser space`
  - `on the touch screen of a registered device the shortcut row is there even in the wide layout`, `not in the Mac window`
- [ ] **Step 2:** `pnpm --filter @krill/web test keyboard-inset` → fails
- [ ] **Step 3: Implement.** The keyboard height is subtracted only at the roots of `App` and `MobileApp`, and the calculation in `MobileSpacePane` is removed. The root of `App` changes to `100dvh` with `env(safe-area-inset-*)` padding on all four sides. `main.tsx` gives `keys` to the `TerminalPane` of the wide layout when `who.kind === 'device' && matchMedia('(pointer: coarse)').matches`.
- [ ] **Step 4:** The new tests, `mobile-space.test.tsx` and `pnpm --filter @krill/web e2e mobile-mock.spec.ts` pass
- [ ] **Step 5:** `pnpm check`, commit `web(remote): safe areas and on-screen keyboard on tablets`

### Task 4: Full screens for files and all of Git on the phone

**Files:** Create `src/mobile/PanelScreen.tsx`, `test/mobile-panels.test.tsx` · Modify `src/mobile/MobileApp.tsx`, `src/mobile/SpacesScreen.tsx`, `src/mobile/ChangesScreen.tsx`, `src/theme/tokens.css`, `src/i18n/{ko,en}.ts`

**Interfaces:**

```ts
// Consumes: FilesPanel, GitPanel, useGit (as they are now)
// Produces
export function PanelScreen(p: { store: KrillStore; kind: 'files' | 'git'; onBack(): void; onOpened(): void }): ReactNode
// SpacesScreen: onFiles?(): void   ChangesScreen: onAll?(): void
```

- [ ] **Step 1: Failing tests**
  - `Files button in Spaces → expand a folder → pressing a file opens a file tab and goes to the session screen`
  - `if no worktree is chosen, the list to choose from comes first`
  - `All Git actions in Changes → choosing in the branch menu sends { op: 'switch' }`
  - `staging only one file and pressing Commit & push puts only that file in the commit`
  - `going back returns from files to Spaces and from Git to Changes`
- [ ] **Step 2:** `pnpm --filter @krill/web test mobile-panels` → fails
- [ ] **Step 3: Implement.** The header has the same shape as `ChangesScreen` (back 44, title 22px). The list for choosing a worktree is taken out of `ChangesScreen` and shared. The body is wrapped in `data-touch`, and `tokens.css` sets a minimum button height of 44px and input text of 16px inside it (prevents iOS zoom). Texts (Korean and English in the i18n files): `Files`, `All Git actions`.
- [ ] **Step 4:** The new tests and the existing `mobile.test.tsx` pass
- [ ] **Step 5:** `pnpm check`, commit `web(mobile): file browsing and all Git features on the phone`

### Task 5: Split terminals and the tab menu on the phone

**Files:** Create `src/chrome/tab-menu.ts`, `test/mobile-split.test.tsx` · Modify `src/App.tsx`, `src/main.tsx`, `src/mobile/SessionScreen.tsx`, `src/api/store.ts`

**Interfaces (Produces):**

```ts
// tab-menu.ts (moves MenuItem and tabMenuItems of App.tsx. Takes the pane the terminal items will use)
export type MenuItem = { label: string; danger?: boolean; disabled?: boolean; run(): void }
export function tabMenuItems(store: KrillStore, tab: Tab, t: Translate, pane?: Pane): MenuItem[]
// store.ts: the pane viewed on the phone. shown?: string (paneKey) in TerminalTab
showPane(tabId: string, pane: Pane): void
export function shownPane(tab: TerminalTab): Pane | undefined   // the last pane if shown is missing or gone
```

- [ ] **Step 1: Failing tests**
  - `no pane row with one pane, one with two`
  - `choosing a pane draws only that terminal` (one `data-terminal` given by `renderTab`)
  - `if the viewed pane disappears, shows the last pane`
  - `Split right in ⋮ sends terminal.open and shows the new pane`
  - `⋮ has the same items as the desktop, and ending the terminal ends the pane being viewed`
- [ ] **Step 2:** `pnpm --filter @krill/web test mobile-split` → fails
- [ ] **Step 3: Implement.** The phone `renderTab` of `main.tsx` uses `shownPane(tab)` instead of `tab.panes.at(-1)`. Only the visible pane is mounted, so that the phone size applies only to it. `splitRight` sets the new pane as `shown`. The desktop menu is called without `pane` and uses the last pane as now.
- [ ] **Step 4:** The new tests, `store-phone.test.ts` and `SplitView.test.tsx` pass
- [ ] **Step 5:** `pnpm check`, commit `web(mobile): split terminals and the tab menu on the phone`

### Task 6: Screen check and result document

**Files:** Create `e2e/tablet-mock.spec.ts`, `docs/analysis/NN-remote-parity-r1.md` (NN is the free number when merging) · Modify `docs/analysis/README.md`

- [ ] **Step 1: Tablet e2e** (`?mock=1&device=1&lang=en`)
  - 820×1180: `[data-region=center]` is 820 wide; opening the left drawer and pressing a terminal closes the drawer and shows the terminal
  - 1024×1366: left docked at 260, center at least 700, right a drawer
  - 1180×820: both docked, center at least 570
  - At the four widths (390, 820, 1024, 1180), `document.documentElement.scrollWidth <= innerWidth`
- [ ] **Step 2:** `pnpm --filter @krill/web e2e` and `e2e:pwa` all pass
- [ ] **Step 3: Simulator check.** Open the real server (test worktrees only) in Safari on an iPad and an iPhone and look at the drawers, long press, dragging splits, on-screen keyboard, Korean input and rotation. Items not seen are written as not seen.
- [ ] **Step 4:** Write what passed, what was fixed and the remaining limits in the result document. `pnpm check`, commit `docs(analysis): remote parity R1 results`
- [ ] **Step 5: Stop.** Ask the user whether to install it in krill on the local Mac, and plan R2 after getting feedback from the user's own use on an iPad and a phone.

## Not done

Remote management and the additional lock (R2), my browser tabs and free editing of workflows on the phone (R3), native apps, server changes
