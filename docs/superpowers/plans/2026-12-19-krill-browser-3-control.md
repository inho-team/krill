# krill browser stage 3 (control and sign-in) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user takes over an agent space, operates it directly and gives it back; only the sign-in of an approved site is copied to that space; and my sign-ins survive quitting and restarting krill.

**Architecture:** Only `BrowserAgents` on the server changes the control state. Every change sends the run's abort signal with the reason, so both the action in progress and the remaining actions stop. The Electron side (`BrowserHost`) places pages in the krill window or returns them to a transparent window depending on who drives the space, and is in charge of copying sign-ins and encrypted storage.

**Tech Stack:** TypeScript, Electron 45.8.2 (`WebContentsView`, the asynchronous API of `safeStorage`), hono, zod, tldts (computing the registrable domain), vitest, Playwright (Electron)

**Spec:** [krill browser design](../specs/2026-12-19-krill-browser-design.md) sections 4.1, 4.2, 6.1, 6.4, 7, 8 and 9. Basis: [stage 0](../../analysis/26-browser-probe.md), [stage 2](../../analysis/29-browser-agent.md)

## Global Constraints

- Agent actions and reading work only in `agent`. In `waiting` and `user`, not even page addresses and titles are given to the agent.
- Giving back and approving are possible only on the krill screen (session token). They are not in the command token's routes or on the external port.
- A run whose control changed does not come back to life. After getting control back, a new run starts and all earlier element numbers are `stale_ref`.
- The scope of a sign-in copy is one registrable domain (`app.example.co.kr` → `example.co.kr`). Public suffixes such as `co.kr` are refused. `localhost` and IPs are used as they are.
- Approval is asked anew for each request. There is no always allow. A space's sign-in goes to my storage only when the user chooses it.
- Sign-in values (cookies, localStorage) are not left in logs, errors, screens or records.
- Exit code 3: the user is in control, or it is waiting for approval.
- The keychain is used only in the installed app. Test and development runs do not use it.
- Text has both Korean and English.

## Review Focus

1. Taken over during a drag or press: a button must not stay pressed, and a release or click must not happen late. → Task 1
2. The krill screen is reloaded or the tab closed without giving back: the space must stay `user`, and reopening must allow operating on. → Task 3
3. Alert dialogs, dropdowns, file pickers and sign-in popups while the user operates: they must open as in an ordinary browser. → Task 3
4. The agent changes the request while the approval card is being read: a request different from the one seen must not be approved. → Task 2
5. The keychain prompt is not answered or is refused: krill must not hang and must not overwrite the stored sign-in file. → Task 5

## Shared names

```ts
// packages/protocol
type BrowserAsk = { id: string } & (
  | { kind: 'handoff'; reason: string }
  | { kind: 'login'; site: string }
  | { kind: 'permission'; site: string; what: string[] })
type BrowserSpaceView = { …; state: 'agent' | 'waiting' | 'user' | 'interrupted'; ask?: BrowserAsk; kept?: true }
type BrowserPage = { …; site?: string }          // only on pages of a space the user is operating
type BrowserSnapshot = { …; login?: 'locked' | 'off' }
CliBrowserWait = { space; answer?: { kind: 'handoff' | 'login' | 'permission'; site?: string; empty?: boolean } }
// packages/browser
ActionErrorCode += 'user_in_control' | 'waiting_approval' | 'denied'
PageDriver.control(user: boolean): Promise<void>   // on getting control back, numbers are discarded too
PageDriver.attach(cdp, { onDialog? })              // where alert dialogs opened while the user operates are answered
// packages/server BrowserHost
control(spaceId: string, who: BrowserOwner): void
message(pageId: string, d: { type: string; message: string }): Promise<boolean>
copyLogin(from: string, to: string, site: string): Promise<number>   // number of items moved
BrowserHostEvents.permission(pageId, site, what): Promise<boolean>
BrowserHostEvents.login(state: 'ready' | 'locked' | 'off'): void
// packages/server BrowserAgents
take(id) · giveBack(id, saveSite?) · answer(id, askId, allow)          // screen
handoff(id, reason) · login(id, site) · wait(id, ms, signal) · keep(id)  // command
```

### Task 1: control switching in PageDriver

**Files:** Modify `packages/browser/src/{page,in-page,errors}.ts`; Test `packages/browser/test/control.test.ts` (fake CDP)

- [ ] Failing tests: `sends no CDP command at all after stopping` (including commands that follow a wait), `throws the abort reason as is if it is an ActionError`, `if stopped while pressed, releases outside the screen` (x and y of `mouseReleased` are negative), `after getting control back, old numbers are stale_ref`, `while the user operates, turns off file picker interception and guards and passes alert dialogs to onDialog`
- [ ] `pnpm --filter @krill/browser test` → only the new tests fail
- [ ] Implement. The guard code (`GUARD`) is turned on and off with an event whose name is chosen at random for each run. The page cannot know that name.
- [ ] Tests pass → commit `browser(page): stop input and release the guards when control changes`

### Task 2: control state and routes on the server

**Files:** Modify `packages/protocol/src/{browser,browser-agent,errors}.ts`, `packages/server/src/{browser,browser-agent,browser-routes,browser-cli-routes,browser-url,index}.ts`; Create `packages/server/src/browser-site.ts`; Test `packages/server/test/{browser-control,browser-site,browser-cli,browser-routes}.test.ts`

- [ ] Failing tests: every transition in the table of section 4.1; taking over during a run (the action in progress ends with `user_in_control`, the next action of the same run is refused too, and that run stays refused after giving back); actions and reading in `waiting` are `waiting_approval`; a denial is reported to the next command as `denied` only once; an `askId` different from the request seen is refused; public suffixes refused; `copyLogin` only on approval; refused if the site chosen when giving back is not the site of an open page; `user` and `waiting` do not go idle; after `keep`, agent commands are `space_closed`; `take`, `return` and `answer` refused with the command token; agent commands do not reach the user's tabs
- [ ] Confirm failure → implement → pass → commit `browser(server): control state and approval`

### Task 3: showing a taken-over space in Electron

**Files:** Modify `apps/desktop/src/browser-host.ts`; Test `apps/desktop/test/browser-control.test.ts`, `apps/desktop/test/site.ts`

- [ ] Failing tests (built app): taking over during a script of repeated clicks means the page's input count does not grow afterwards, the taken-over page is placed in the krill window and real input goes in, alert dialogs open for the user, a popup opens in the same space when the user clicks, giving back returns it to 1280×800 and the agent goes on operating, pages in the agent state are not placed, a location permission request becomes `waiting`
- [ ] Confirm failure → implement → pass → commit `browser(desktop): operate a taken-over space in the krill window`

### Task 4: copying sign-ins

**Files:** Create `apps/desktop/src/browser-login.ts`; Modify `apps/desktop/src/browser-host.ts`; Test `apps/desktop/test/browser-login.test.ts`

- [ ] Failing tests: with my tabs signed in to two sites (`127.0.0.1`, `localhost`), approving only one gives cookies (`httpOnly` included) and localStorage only to that space, and not to the other site or other spaces; cookies changed in the space do not come to my tabs; if chosen when giving back, they are saved to my tabs; no request goes to the site during copying
- [ ] Confirm failure → implement → pass → commit `browser(desktop): copy only the sign-in of an approved site`

### Task 5: storing my sign-ins

**Files:** Modify `apps/desktop/src/{browser-login,browser-host,main}.ts`; Test `apps/desktop/test/{login-store,browser-login}.test.ts`

- [ ] Failing tests: sign-ins remain after quitting and restarting the app (cookies, localStorage); the file has no values in plain text and its permissions are 600; if the key opens late, it opens first without sign-ins and reports `locked`; if the key is refused it is `off` and the file stays as it is; test and development runs do not call the keychain
- [ ] Confirm failure → implement → pass → commit `browser(desktop): store my sign-ins encrypted with a keychain key`

### Task 6: command and skill

**Files:** Modify `packages/cli/src/{browser,browser-script,run}.ts`, `packages/cli/src/skills/krill-browser.md`, `packages/cli/stubs/krill-browser/SKILL.md`; Test `packages/cli/test/{browser,skills}.test.ts`

- [ ] Failing tests: `login` and `handoff` exit 3 after requesting; `wait` gives 0 when allowed or given back, 3 when time runs out, 1 when denied (`denied`); `create --login`; `finish --keep`; if control changes during a run, 3 and the number of finished actions
- [ ] Confirm failure → implement → pass → commit `cli(browser): login, handoff, wait, --keep`

### Task 7: screen

**Files:** Modify `apps/web/src/browser/{SpacePane,SpaceList,BrowserPane}.tsx`, `apps/web/src/api/{client,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`, notice position; Create `apps/web/src/browser/{AskCard,usePlacedPage}.ts(x)`; Test `apps/web/test/browser-space.test.tsx`

- [ ] Failing tests: `[Take over]` and `[Give back to Seoha]`, guidance when a page is clicked in view-only mode, the taken-over page is placed and a still image shows when a menu overlaps, moving to the page when a popup opens, the approval card (site, space, member, ticket, meaning, `Allow this time`/`Reject`), the choice to save the sign-in starts unchecked, state badges in the list, the notice that my tab's sign-in is locked
- [ ] Confirm failure → implement → pass. The stage 1 problem of notices hidden behind the page is fixed together → commit `browser(web): taking over, giving back and approval cards`

### Task 8: full check and documents

- [ ] `pnpm check` and real app tests, screen captures checked (captures not committed), design sections 4.1, 7.1, 7.4 and 9 and the result document updated
