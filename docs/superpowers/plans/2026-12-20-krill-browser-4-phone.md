# krill browser stage 4 (phone and Needs you) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A login handed over by an agent is finished on the phone and given back, and the agent continues. Spaces that need an answer can be seen from the Needs you count and phone alerts.

**Architecture:** For each page only one CDP screen transfer (`Page.startScreencast`) is turned on, only the one latest picture waits per viewing screen, and it is sent over the new WebSocket `/api/v1/browser-ws`. The picture format and text input are shared with the device pane. Control state is still changed only by `BrowserAgents`, and where the user operates is split into the Mac window (`user`) and a remote screen (`remote`). When remote, the page stays in a transparent window at the size of the remote screen, and anything that opens an operating system window on the Mac stays blocked.

**Tech Stack:** TypeScript, Electron 45.8.2, CDP, hono, zod, ws, React, vitest, Playwright

**Spec:** [krill browser design](../specs/2026-12-19-krill-browser-design.md) sections 5.1, 5.2, 7, 8, 9, 10. Basis: [stage 3](../../analysis/33-browser-control.md)

## Global Constraints

- Screen transfer is on only while a screen is viewing. Only the one latest picture waits per screen.
- Phone input is accepted only when the space is `user` and remotely operated. Any other input is not sent to the page at all.
- My tabs are not sent to the phone. On the external port, addresses, titles, screens and operation of my tabs are all refused. There is no reset of login files either.
- When a device is revoked, screen transfer and input are cut at once with 4401. The screen cannot be viewed with a command token.
- Taking over on the phone uses the phone size, and giving back uses 1280×800. When viewed together, the size is that of the side that operated last.
- During remote operation, no dropdown, alert, file chooser or print window opens on the Mac, no sound plays and the clipboard does not change.
- Text typed by the user is not left in logs, errors or records.
- `ExternalAccess.listen(port, origins, gate?)` is shared by the Tailscale and Cloudflare ports, and `gate` runs before the WebSocket upgrade. It is not changed.
- Touch targets on the phone are at least 44px. Texts exist in both Korean and English.

## Review Focus

1. The Mac takes over or the phone disconnects in the middle of a press on the phone: nothing must stay pressed and no later input may go in. → Tasks 1, 3
2. The phone screen turns off and on, or the connection changes: the space must stay operable and an open alert must be shown again. → Tasks 3, 5
3. A dropdown, date or alert is met on the phone: it must be answerable on the phone. → Tasks 1, 5
4. A login popup opens and closes: on the phone too the popup must come to the front, and when it closes the original page must return. → Task 5
5. When an alert is pressed, the app is off or the space has ended in the meantime: after starting it must open the space, or quietly show the first screen if the space has ended. → Task 6

## Shared names

```ts
// packages/protocol/browser-screen.ts
BrowserScreenInput =                                   // screen → server (strict)
  | { type: 'size'; width: int 200..2000; height: int 200..2000 }
  | { type: 'touch'; phase: 'begin' | 'move' | 'end'; x: 0..1; y: 0..1 }
  | { type: 'wheel'; x: 0..1; y: 0..1; dx: number; dy: number }   // page px, ±5000
  | { type: 'text'; text: max 5000 }
  | { type: 'key'; key: key of DeviceInput }
  | { type: 'answer'; id: string; value: boolean | string | number[] }
type BrowserPrompt = { id: string } & (
  | { kind: 'dialog'; dialog: string; message: string }
  | { kind: 'select'; multiple: boolean; options: { label: string; disabled?: true; selected?: true }[] }
  | { kind: 'input'; input: string; value: string; min?: string; max?: string })
type BrowserScreenMessage =                             // server → screen (pictures are device frame kind 1, size 0×0)
  | { type: 'prompt'; prompt: BrowserPrompt | null }
  | { type: 'notice'; code: 'file' }
BrowserSpaceView.remote?: true                          // the user is operating from a remote screen
BrowserTake = { remote?: boolean }
Alert += { space?: string; ask?: 'handoff' | 'login' | 'permission' }
// packages/browser
type Operator = 'agent' | 'user' | 'remote'
PageDriver.control(who: Operator)
AttachOptions = { who?: Operator; onDialog?; onPick?(p: Pick): Promise<string | number[] | undefined>; onFile?(): void }
type PageInput = { type: 'touch'; phase: 'begin'|'move'|'end'|'cancel'; x; y } | { type: 'wheel'; x; y; dx; dy } | text | key   // px
PageDriver.input(m: PageInput): void                    // discarded if not remote
// packages/server
BrowserHost.control(spaceId, who: Operator) · BrowserHost.resize(spaceId, size: { width; height })
BrowserAgents.take(id, remote?) · input(pageId, m) · resize(spaceId, size) · prompts (event)
BrowserScreens.attach(pageId, viewer): { input(m); close() }   // BrowserError for a missing page
/api/v1/browser-ws?page=<page id>                       // missing page 4404, revoked 4401
```

### Task 1: Remote operation of PageDriver

**Files:** Modify `packages/browser/src/{page,in-page,index}.ts`; Create `packages/browser/src/remote.ts`; Test `packages/browser/test/remote.test.ts`

- [ ] Failing tests: `when remote is in control, keeps protection on and asks only about alerts`, `does not send input if not remote`, `turns touch, wheel, text and keys into CDP commands` (Enter includes the character `\r`), `sends touchCancel if control changes while pressed`, `does not send move or end without a press`, `pressing a picker asks and puts the answer in that document` (binding → `contextId` of `Runtime.evaluate`), `discards picker notifications that arrive when not remote`, `reports file choosing through onFile`
- [ ] `pnpm --filter @krill/browser exec vitest run` → only the new tests fail
- [ ] Implement. Picker watching is put in a separate isolated world the page cannot see, and reports through `Runtime.addBinding({ executionContextName })`. It watches only `select` and `date|time|month|week|datetime-local|color`.
- [ ] Passes → commit `browser(page): input and pickers from a remote screen`

### Task 2: Remote operation state

**Files:** Modify `packages/server/src/{browser,browser-agent,browser-routes,external,ws,index}.ts`, `packages/protocol/src/browser.ts`, `apps/desktop/src/browser-host.ts`; Test `packages/server/test/{browser-control,browser-routes,external}.test.ts`

- [ ] Failing tests: `taking over remotely tells the host and the driver remote`, `can move between the Mac and remote` (the run does not come back to life), `giving back removes the remote mark`, `the external port accepts taking over, giving back, answers, ending and space page navigation and always takes over as remote`, `the external port refuses opening, navigating and closing my tabs and resetting logins` (404), `devices get browser.changed without my tabs and login state`
- [ ] Implement. The space routes are split into a function and attached to both ports. For `remote`, the desktop host uses a transparent window, muting and permission questions as for `agent`, but does not stop the address being opened and uses the `resize` size.
- [ ] Passes → commit `browser(server): take over and give back from a remote screen`

### Task 3: Screen transfer

**Files:** Create `packages/protocol/src/browser-screen.ts`, `packages/server/src/{browser-screen,browser-ws}.ts`; Modify `ws.ts`, `index.ts`; Test `packages/server/test/{browser-screen,browser-ws}.test.ts`

- [ ] Failing tests: `one transfer even with several viewers, stopped when all leave`, `a screen that attaches late gets the last picture at once`, `keeps only the one latest picture for a slow screen`, `turns the transfer on again when a resting page reopens`, `discards input and size when not in control`, `follows the size of the screen that operated last`, `releases what was pressed when disconnected`, `shows an alert and accepts the answer only once, and shows it again to a reattached screen`, `a revoked device gets 4401`, `a missing page and my tabs get 4404`, `a command token gets 401`
- [ ] Implement: `Page.startScreencast { format: 'jpeg', quality: 60, maxWidth: 1600, maxHeight: 1600 }`. Coordinates are converted with `deviceWidth/deviceHeight` of the last frame.
- [ ] Passes → commit `browser(server): space screen transfer`

### Task 4: Sharing text input

**Files:** Create `apps/web/src/device/KeySink.tsx`; Modify `DevicePane.tsx`; Test the existing `device-pane.test.tsx` (passes unchanged), `key-sink.test.tsx` (`sends pasted text at once`)

- [ ] Move the handlers of the hidden textarea to `KeySink({ live, label, onInput, onTyping, ref })`. Commit `web(device): make text input shared`

### Task 5: Space screen (desktop, ordinary browser, phone)

**Files:** Create `apps/web/src/browser/{ScreenView,PromptSheet,useSpace,MobileSpacePane}.tsx`; Modify `SpacePane.tsx`, `AskCard.tsx`, `api/{client,store,mock}.ts`, `App.tsx`, `mobile/SessionScreen.tsx`, `i18n/{ko,en}.ts`; Test `browser-space.test.tsx`, `mobile-space.test.tsx`

- [ ] Failing tests: `viewing draws from the screen transfer`, `taking over on the phone sends the size and touches`, `pressing while the agent is in control only shows a notice`, `while operated on the phone, the Mac shows [Control here]` (and the reverse), `answers alerts, lists and dates`, `paste`, `reattaches when the connection drops`, `a new window comes to the front and returns when closed`, `the phone does not create my tabs`
- [ ] Implement: the phone layout is mockup section 5.4 (address mono 12, page r12, below it a 6px dot and `{name} is driving`, padding `10px 12px 16px`, gap 10). Beside the mark below, `Take over` and `Return`; while in control, back, reload, keyboard and paste.
- [ ] Passes → commit `web(browser): view and operate a space on the phone`

### Task 6: Needs you and alerts

**Files:** Modify `alerts.ts`, `push.ts`(server·protocol), `index.ts`, `App.tsx`, `mobile/{MobileApp,SpacesScreen,TeamsScreen}.tsx`, `pwa/sw-source.ts`; Create `apps/web/src/pwa/open-space.ts`; Test `alerts`, `push`, `pwa-sw`, `mobile`, `browser-space`

- [ ] Failing tests: `announces a space that needs an answer once per request`, `puts the space id in the push`, `adds spaces to the header count and pressing it opens that space`, `spaces show in mobile Spaces and Teams`, `pressing an alert tells an open window the space, or opens /?space= if there is none`, `opens the space after the list arrives and removes space from the address`, `does not open an ended space`
- [ ] Passes → commit `browser(alerts): announce spaces that need an answer on the phone`

### Task 7: Real app check and documents

**Files:** Create `apps/desktop/test/browser-phone.test.ts`, `docs/analysis/35-browser-phone.md` (check the number again); Modify `docs/analysis/README.md`, design sections 5.2 and 9

- [ ] Test of the done condition: the real app, the external port, the cookie of a registered device, 390×844 Chromium. Agent `handoff` → take over on the phone → type Korean and a password in the test page, answer a dropdown and an alert → log in → give back → `wait` ends and it reads the logged-in page. Then `the screen drops when the device is revoked`
- [ ] Check on the Mac side: focus, clipboard and windows of the Mac do not change during remote operation
- [ ] Check keyboard input and scrolling in Chrome on the Android emulator (krill-api36)
- [ ] `pnpm check`, check screen captures (not committed), result document → commit

## Not done

Uploading files from the phone (it says to do it on the Mac), two-finger zoom, viewing my tabs on the phone, messages to teammate sessions about control being given back (stage 5).
