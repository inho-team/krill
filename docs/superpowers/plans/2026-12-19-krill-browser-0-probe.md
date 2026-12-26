# krill browser stage 0 (probe) plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Before building the krill browser, check six uncertain points, including Google sign-in, with real Electron.

**Architecture:** Build a small Electron program, separate from the krill app, in `spikes/browser-probe/`. It checks automatically with local test pages, and only signing in is done by the user. Test code does not move into the product; only the result document and design changes carry over to the next stage.

**Tech Stack:** Electron 45.8.2 (the one in `apps/desktop`), Node 24, `node:assert`, CDP (`webContents.debugger`).

**Spec:** `docs/superpowers/specs/2026-12-19-krill-browser-design.md` section 9

## Global Constraints

- Work in a separate worktree and the branch `browser-0-probe`. Do not change the branch of the shared checkout.
- Do not change product code (`apps/`, `packages/`) or the lock file. Do not add new dependencies to the repository.
- `userData` is only ever `krill-browser-probe-*` made with `mkdtemp`. Do not read the data of the installed krill or orca.
- When deleting, print the path, and delete only if it is inside the temporary folder and its name starts with `krill-browser-probe-`.
- Do not open a remote debugging port. Do not disguise the User-Agent as Chrome.
- Cookie values, accounts, emails, full addresses and captures of sign-in screens are not left in logs, documents or commits. For cookies write only the count, and for addresses only the host.
- End only PIDs started by the test. Comments and documents are written in Korean.

## Review Focus

- Screen capture never finishes only when there is no window → give it a 5 second limit and record a failure (Task 1).
- Node numbers overlap in an iframe of another process → even with the same number, the button of each frame must be pressed (Task 2).
- The page changes after reading → pressing with an old number gives `stale_ref` and the click count is 0 (Task 2).
- The first Google screen opens but it is refused after the password or two-step verification → it passes only on reaching the signed-in screen (Task 4).
- A copied sign-in works at first but soon drops → check again after a reload and after 10 minutes, and also see that the original tab stays signed in (Task 4).

## Files

| File | Role |
| --- | --- |
| `spikes/browser-probe/harness.mjs` | Temporary data folder, page creation, CDP, printing results |
| `spikes/browser-probe/fixtures.mjs` | Two local test page servers (different origins) |
| `spikes/browser-probe/q1-background.mjs` | Behavior and memory of hidden pages |
| `spikes/browser-probe/q2-snapshot.mjs` | Reading pages, element numbers, `evaluate` |
| `spikes/browser-probe/q4-login.mjs` | Signing in and copying |
| `spikes/browser-probe/q5-encryption.sh` | Cookie encryption and adhoc re-signing |
| `docs/analysis/18-browser-probe.md` | Results (the next number if it is already used) |

All `.mjs` tests run with `pnpm --filter @krill/desktop exec electron "$PWD/spikes/browser-probe/<file>"`. Each item prints one line `PASS|FAIL|INFO <name> <measurement>`, and the exit code is 1 if there is a `FAIL`.

---

### Task 1: hidden pages and memory

**Files:** Create `harness.mjs`, `fixtures.mjs`, `q1-background.mjs`

**Interfaces — Produces:**
- `startProbe(): Promise<{ dataDir: string; cleanup(): Promise<void> }>`
- `openPage(opts: { partition: string; host: 'none' | 'hidden-window' | 'window'; url: string }): Promise<ProbePage>`
- `ProbePage = { view: WebContentsView; cdp(method: string, params?: object, sessionId?: string): Promise<any>; close(): Promise<void> }`. `cdp` fails after 5 seconds.
- `check(name: string, ok: boolean, info?: string): void`
- `startFixtures(): Promise<{ a: string; b: string; hits(id: string): number; close(): Promise<void> }>`. `a` and `b` are different ports on `127.0.0.1` and `localhost`.

- [ ] **Step 1: Write the tests.** For each `host`, check the following.

```js
check(`${host}: click`, fixtures.hits('save') === 1)
check(`${host}: accessibility tree`, axNodes.some((n) => n.name?.value === 'Save'))
check(`${host}: screen capture`, pngSize.width > 0 && pngSize.height > 0)
check(`${host}: screencast`, frames >= 5) // moving test page, 5 seconds
check(`${host}: focus kept`, focusedBefore === focusedAfter)
```

- [ ] **Step 2: Write the lifetime tests.** Move a page attached to `window` to a hidden window and close the original window. Values entered in the form must remain and clicking must work. Within 5 seconds after `close()`, the renderer PID of the page must disappear from `app.getAppMetrics()`.
- [ ] **Step 3: Build the harness and test pages and run them.** Expected: at least one of `none` and `hidden-window` is all `PASS`.
- [ ] **Step 4: Measure memory.** With 0 pages, 1 space and 4 spaces (a separate partition and 1 page per space), measure the sum of `memory.workingSetSize` of all processes 3 times after 30 seconds and print the median as `INFO`.
- [ ] **Step 5: Commit.** `spike(browser): hidden page and memory tests`

### Task 2: reading pages and `evaluate`

**Files:** Create `q2-snapshot.mjs`; Modify `fixtures.mjs`

**Interfaces — Consumes:** `openPage`, `check`, `startFixtures` of Task 1

**Produces:**
- `snapshot(page): Promise<{ text: string; refs: Map<number, Ref> }>`
- `Ref = { sessionId?: string; frameId: string; loaderId: string; backendNodeId: number; role: string; name: string }`
- `clickRef(page, ref: Ref): Promise<void>`. Fails with `code: 'stale_ref'` if the document or node is gone.

- [ ] **Step 1: Add test pages.** Same-origin iframe, cross-origin iframe, open shadow DOM, two buttons with the same name, a password field (value `secret-probe`), an off-screen button, a page with 1,000 controls.
- [ ] **Step 2: Write the reading tests.**

```js
for (const id of ['top', 'same-frame', 'cross-frame', 'shadow', 'dup-1', 'dup-2', 'below-fold']) {
  await clickRef(page, refFor(id))
  check(`click ${id}`, fixtures.hits(id) === 1)
}
check('same when read twice', first.text === second.text)
check('password masked', !first.text.includes('secret-probe'))
check('found 1,000', big.refs.size === 1000)
check('1,000 within 1 second', medianMs < 1000) // median of 5
check('changed document', staleError.code === 'stale_ref' && fixtures.hits('after-reload') === 0)
```

- [ ] **Step 3: Implement with `Accessibility.getFullAXTree` and `Target.setAutoAttach` (`flatten: true`) and run.** Items that fail stay as `FAIL` with the reason they could not be fixed.
- [ ] **Step 4: Test read-only `evaluate`.** Give `throwOnSideEffect: true` to `Runtime.evaluate`.
  - Must be refused: `setTimeout(() => {}, 0)`, `document.addEventListener('input', () => {})`, `fetch('/hit')`, `document.title = 'x'`, `localStorage.setItem('x', '1')`
  - Must work: `document.title`, `document.querySelectorAll('button').length`, `[...document.querySelectorAll('button')].map((b) => b.textContent)`, `getComputedStyle(document.body).color`
  - For refused code, confirm from the page state and the number of server requests that nothing really changed.
- [ ] **Step 5: Commit.** `spike(browser): page reading and read-only evaluation tests`

### Task 3: telling agent sessions apart

**Files:** none (results are recorded in Task 6)

- [ ] **Step 1:** Create one Claude and one Codex session in a test worktree. Separate the case of starting from a terminal and the case of starting from the krill agent tab.
- [ ] **Step 2:** Have each agent run `env | cut -d= -f1 | grep '^ORCA_' | sort`. Values are not printed.
- [ ] **Step 3:** If a variable points to the session, record only `match/no match` for whether it equals the `sessionId` or `terminalId` krill knows.
- [ ] **Step 4:** Delete only the sessions and worktrees created. Before deleting, print the targets and confirm they are test paths.

### Task 4: signing in to Google and other sites (the user takes part)

**Files:** Create `q4-login.mjs`

**Interfaces — Consumes:** `startProbe`, `openPage`

**Produces:** `copyLogin(from: Session, to: Session, site: string): Promise<{ cookies: number; localStorage: number }>`

- [ ] **Step 1: Check `copyLogin` with local test pages.** Sign in to two sites and copy only one. The copied site must be signed in, and the other site must have 0 cookies. `httpOnly`, `secure`, `sameSite`, the expiry time and host-only must equal the original.
- [ ] **Step 2: Build the sign-in window.** With an address bar, back, reload and an `Open in isolated space` button. `window.open` opens as a new window with the same storage and keeps `opener`. The User-Agent can be chosen from two: `default` and `without only the app name` (the Electron mark stays).
- [ ] **Step 3: Ask the user to sign in.** Before opening the window, tell them that temporary storage is used and is deleted after the test. The agent does not read or capture the screen during sign-in.

| Order | Target | Pass criterion |
| --- | --- | --- |
| 1 | Signing in to Google directly | The account screen opens after the password and two-step verification |
| 2 | "Sign in with Google" on another site | The popup closes and the original site is signed in |
| 3 | GitHub, Naver, Kakao | The first signed-in screen opens. Skipped if there is no account or the user does not want it |

- [ ] **Step 4: Compare the results of the two User-Agents.** If one passes, for the other only see whether the Google sign-in screen opens. If a passkey is demanded, write down whether it is possible to move to another verification method.
- [ ] **Step 5: Check copying.** For Google and each site that passed, after `copyLogin` the user checks that the isolated space is signed in, that it stays so after a reload and after 10 minutes, and that the original tab is still signed in.
- [ ] **Step 6: Judge.** If row 1 or 2 of the table fails, write down the step that was refused and the text on screen, and stop. Do not work around it by disguise; decide the direction with the user. If only copying fails, write in the results the option of changing the default to "sign in directly in the space".
- [ ] **Step 7: Delete the temporary storage and commit.** `spike(browser): sign-in and sign-in copy tests`

### Task 5: cookie encryption and adhoc signing

**Files:** Create `q5-encryption.sh`

- [ ] **Step 1: Tell the user.** Tell them that a test item will appear in the keychain and a prompt may open, and get consent.
- [ ] **Step 2: Copy the Electron app to a temporary folder.** Change the app name and bundle ID to `krill-browser-probe`, turn on `EnableCookieEncryption` with `@electron/fuses` fetched only in the temporary folder, and sign with `codesign --force --deep --sign -`.
- [ ] **Step 3: Check storage.** Store a test cookie with the value `cookie-probe` and quit the app. `cookie-probe` must not be in the cookie DB file as plain text, and the cookie must be readable after starting again.
- [ ] **Step 4: Imitate a reinstall.** Change one line of JS inside the app, sign adhoc again and start it. Record whether a keychain prompt opens and whether the cookie remains.
- [ ] **Step 5: Clean up and commit.** Delete only the keychain item named exactly `krill-browser-probe Safe Storage` and the temporary folder. `spike(browser): cookie encryption test`

### Task 6: results and design changes

**Files:** Create `docs/analysis/18-browser-probe.md`; Modify `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-19-krill-browser-design.md`

- [ ] **Step 1: Write the result document.** One table with the verdict, measurements and effect on the design for each of the six items. What could not be checked is written as not checked.
- [ ] **Step 2: Fix the design.** Replace the assumptions in sections 4.2 (space limit), 5.1 (hidden window), 6.2 (`evaluate`), 7.1 (copying sign-in), 7.4 (encryption, User-Agent) and 8 (telling sessions apart) with the results.
- [ ] **Step 3: Check personal data.** Search the changed files to confirm there are no emails, cookie values, full addresses or `/Users/`.
- [ ] **Step 4:** Confirm `pnpm check` passes and commit. `docs(browser): stage 0 probe results and design changes`
- [ ] **Step 5: Report to the user.** Tell them whether stage 1 can start and what changed in the design, and get approval.
