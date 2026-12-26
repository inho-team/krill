# krill browser stage 1 (tabs and spaces) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use the web in browser tabs in the center pane, keep agent spaces alive when the window is closed, and make page processes go away when a space is closed.

**Architecture:** `BrowserService` in `packages/server` is the single source of truth for spaces and pages and has `BrowserHost` injected. `apps/desktop` implements `BrowserHost` with `WebContentsView`. The web UI reports the position of the page area through preload and gets the page list only over the local WebSocket.

**Tech Stack:** TypeScript strict, Electron 45.8.2, Hono, ws, React 19, vitest, Playwright `_electron`.

**Spec:** [krill browser design](../specs/2026-12-19-krill-browser-design.md), basis: [stage 0 results](../../analysis/26-browser-probe.md)

## Global Constraints

- Pages get no preload or Node features, with `sandbox` and `contextIsolation` on. No remote debugging port is opened.
- Only `http`, `https` and `about:blank` addresses open. `file:` and krill's own ports are blocked.
- My tabs are visible only in the desktop app. The external port (phone, Cloudflare) has neither the list nor the routes.
- The User-Agent is not disguised as Chrome. Only the app name is removed from the default.
- My sign-ins are kept only in memory (how to store them is decided with the user before stage 3).
- Screen text has both Korean and English. Code comments in Korean. `pnpm check` before committing.
- Tests use only temporary data folders and local test pages.

## Decided in this plan

| Decision | Reason |
| --- | --- |
| 5 pages per space applies only to agent spaces, and my tabs get 20 | Limiting the tabs I use to 5 makes it hard to use as a browser |
| krill ports are blocked regardless of the host name | So that it cannot be bypassed with another name pointing to `127.0.0.1` |
| After a restart my tabs stay asleep and open when viewed | Reopening every tab uses memory and network all at once |
| My tabs that are not visible are detached from the window. Agent pages are attached to a transparent window | Stage 0: a detached page stays alive too, but the screencast works only in a transparent window |
| Unloading after 30 idle minutes, the "Interrupted" list and the agent space screen are stage 2 | There is no use for them until agent commands exist |
| Search from the address bar, page fullscreen and a context menu are not built | Not in the design. Decided after trying it |

## Review Focus

1. When a page calls `window.close()` (when a sign-in popup finishes), the tab goes away too. → Task 2
2. A state notice that arrives late just as a tab is closed does not bring the tab back. → Task 1, Task 3
3. While a menu or dialog is open, the page does not cover it. → Task 3
4. A page navigating to a krill port or sending a subrequest to it is blocked (redirects included). → Task 2
5. Pressing `⌘R` while viewing a page does not reload the krill screen and lose other tabs. → Task 2

---

### Task 1: protocol and the server's browser service

**Files:**
- Create: `packages/protocol/src/browser.ts`, `packages/server/src/{browser-url,browser,browser-routes}.ts`
- Modify: `packages/protocol/src/{index,errors,messages}.ts`, `packages/server/src/{index,ws}.ts`
- Test: `packages/server/test/{browser-url,browser,browser-routes}.test.ts`

**Interfaces (Produces):**

```ts
// protocol
type BrowserPage = { id: string; url: string; title: string; loading: boolean; canGoBack: boolean
  sleeping?: true; error?: { code: number; text: string }; openerId?: string; background?: true }
type BrowserSnapshot = { available: boolean; pages: BrowserPage[] }   // my tabs only
type BrowserServerMessage = { v: 1; type: 'browser.changed' } & BrowserSnapshot
const BrowserAddress = z.object({ url: z.string().max(8192) }).strict()
// Added to ApiErrorCode: 'browser_unavailable' | 'limit_reached' | 'page_closed' | 'space_closed' | 'blocked_url' | 'bad_url'

// server
function parseAddress(text: string): string            // 'example.com' → 'https://example.com/', 'localhost:5173' → 'http://…'
function isAllowedRequest(url: string, krillPorts: number[]): boolean
class BrowserError extends Error { code; status }
interface BrowserHost {
  bind(events: BrowserHostEvents): void
  open(p: { pageId: string; spaceId: string; owner: 'user' | 'agent'; url: string }): void
  navigate(pageId: string, url: string): void
  back(pageId: string): void
  reload(pageId: string): void
  close(pageId: string): void
  dropSpace(spaceId: string): Promise<void>
}
interface BrowserHostEvents {
  state(pageId: string, patch: Partial<Pick<BrowserPage, 'url' | 'title' | 'loading' | 'canGoBack'>> & { error?: BrowserPage['error'] | null }): void
  popup(openerId: string, url: string, background: boolean): string | undefined   // new page id, undefined if refused
  closed(pageId: string): void
  allows(url: string): boolean
}
class BrowserService extends EventEmitter {            // 'pages'(snapshot): my tabs changed
  snapshot(): BrowserSnapshot
  openMine(address: string): BrowserPage
  navigate(pageId, address) / back(pageId) / reload(pageId) / closePage(pageId)
  createSpace(name: string): { id: string }
  openPage(spaceId: string, address: string): BrowserPage
  closeSpace(spaceId: string): Promise<void>
  close(): Promise<void>
}
// KrillServerOptions.browser?: BrowserHost, KrillServer.browser: BrowserService
```

- A page id is `<space id>-p<number>`, and numbers are not reused. The id of my space is `me`, and an agent space is `sp_` + a value that is hard to guess.
- Local routes: `POST /api/v1/browser/pages` (answer: `BrowserPage`), `POST …/pages/:id/{navigate,back,reload}`, `DELETE …/pages/:id`. Giving a page id of an agent space is `page_closed` (404).
- The setting key `browser.tabs` stores only the `http(s)` addresses of my tabs.

- [ ] **Step 1: Failing tests.** `browser-url`: the examples above, and `file:///etc/hosts`, `javascript:1` and `하늘 색` (Korean text with a space) are `bad_url`; krill ports are all refused for `127.0.0.1`, `localhost`, `[::1]`, other names and `ws:`. `browser` (fake host): opening and state applied, `state` and `closed` arriving after closing are ignored, numbers not reused, pages of agent spaces not in `snapshot()`, the 6th page and 5th agent space are `limit_reached`, closing a space closes all its pages and calls `dropSpace`, a popup appears in the same space with `openerId`, no host is `browser_unavailable`, sleeping tabs restored after a restart and woken with `reload`. `browser-routes`: 401 without a token, 404 on the external port, `browser.changed` does not come to a device WebSocket.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/browser` → Expected: FAIL because the module is missing
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Same command → Expected: PASS. `pnpm --filter @krill/server typecheck` → no errors
- [ ] **Step 5: Commit** `browser(server): space and page service and local API`

### Task 2: the desktop's page host

**Files:**
- Create: `apps/desktop/src/browser-host.ts`, `apps/desktop/src/downloads.ts`
- Modify: `apps/desktop/src/{main,preload,commands,menu}.ts`
- Test: `apps/desktop/test/{browser-smoke,downloads}.test.ts`

**Interfaces:**
- Consumes: `BrowserHost`, `BrowserHostEvents`, `KrillServer.browser` of Task 1
- Produces: `window.krill.browser = { place(pageId: string, bounds: Rect | null): void; capture(pageId: string): Promise<string> }` (capture is a data URL), `'new-browser'` in `DesktopCommand`

- The storage of my space is the memory partition `krill-me`, and agent spaces are `krill-<space id>`. `dropSpace` clears the storage and the temporary download folder.
- IPC is accepted only from the main frame of the krill server origin and used only on my pages.
- New windows become pages of the same space through `createWindow` of `setWindowOpenHandler` and keep `opener`.
- Permissions: my tabs ask with a dialog only while visible, and the answer is remembered until quitting. Agents are refused. Alert dialogs of agent pages are not shown.
- Before the window closes, pages are detached from it. When the krill screen is reloaded, all placed pages are detached.
- Only in the test environment (`KRILL_TEST_HIDDEN=1`) is the service exposed as `globalThis.krillBrowser` to test agent spaces.

- [ ] **Step 1: Failing tests.** With a local test server: opening my tab, title and back; `localStorage` and cookies do not mix between spaces; no `window.krill` or `require` in pages; a popup keeps `opener` and the tab goes away with `window.close()`; navigation, redirects and `fetch` to krill ports are all blocked; position and size as placed; IPC from another page refused; agent permissions refused; downloads go to the space folder and are deleted on closing; my tabs and agent pages stay alive in the same process after the window is closed; closing a space removes its processes and transparent window. `downloads`: `a (1).txt` for the same name.
- [ ] **Step 2:** `node scripts/build.mjs && vitest run --dir test browser` → Expected: FAIL
- [ ] **Step 3: Implement.** `⌘R` reloads only the page if the page has focus, otherwise the krill screen.
- [ ] **Step 4:** Same command and the existing `main-smoke` → Expected: PASS
- [ ] **Step 5: Commit** `browser(desktop): WebContentsView page host`

### Task 3: browser tabs in the web UI

**Files:**
- Create: `apps/web/src/browser/BrowserPane.tsx`, `apps/web/src/browser/cover.ts`
- Modify: `apps/web/src/{App,main}.tsx`, `api/{client,store,mock}.ts`, `terminal/NewTabMenu.tsx`, `mobile/{SessionScreen,NewTabSheet}.tsx`, `chrome/TabRow.tsx`, `i18n/{ko,en}.ts`
- Test: `apps/web/test/{store-browser.test.ts,browser-pane.test.tsx}`, existing `NewTabMenu` and `desktop-commands` tests

**Interfaces:**
- Consumes: messages and routes of Task 1, `window.krill.browser` and `new-browser` of Task 2
- Produces: `BrowserTab = { id: string; kind: 'browser'; pageId: string; title: string }`, `KrillState.browserPages: Record<string, BrowserPage>`, `KrillClient.browser = { open, navigate, back, reload, close }`, `store.openBrowser(url?)`

- Tabs are made from `browser.changed`. Without the desktop channel (`window.krill.browser`) it is ignored.
- Mockup section 4.3: body padding 12; address bar padding 6px 10px, border `--line2`, r8, background `--surface`, gap 8; address mono 12 `--text4`; page area top margin 10, r8.
- If there is a dialog or a menu overlaps the page area, a still image is shown first and then the page is detached.

- [ ] **Step 1: Failing tests.** Tabs created, removed and titled from snapshots; a closed tab does not come back with a late snapshot; a popup opened by the viewed tab comes to the front while `background` stays; only the active tab calls `place`; `null` when switching tabs or unmounting; if a menu overlaps, `capture` then `null`, and placed again when it closes; navigating with Enter in the address input; reasons shown for blocked addresses and pages that could not open; a sleeping tab runs `reload` when viewed; `localhost` guidance in a worktree on another device; `⌘⇧B` and the `+` menu; the menu disabled in an ordinary browser.
- [ ] **Step 2:** `pnpm --filter @krill/web exec vitest run --dir test browser` → Expected: FAIL
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm --filter @krill/web test` → Expected: PASS
- [ ] **Step 5: Commit** `browser(web): browser tabs`

### Task 4: real app check and result document

**Files:**
- Modify: `apps/desktop/test/browser-smoke.test.ts`, `docs/analysis/README.md`, the design document (what changed)
- Create: `docs/analysis/27-browser-tabs.md`

- [ ] **Step 1:** Add tests that check on screen in the built app: `⌘⇧B` command → enter an address → the page is placed at the same position as the area → opening the `+` menu detaches it and shows a still image → closing the tab makes the process go away.
- [ ] **Step 2:** Start the app with a temporary data folder, capture the real screen and look at it (captures are not committed).
- [ ] **Step 3:** Measure the memory of 4 agent spaces again and write the result.
- [ ] **Step 4:** `pnpm check` → Expected: all pass
- [ ] **Step 5: Commit** `docs(browser): stage 1 results`
