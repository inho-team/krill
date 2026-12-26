# krill browser stage 5 (teammates and tickets) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open a browser space from a ticket, have the agent continue when control is given back, and have the agent receive and fix a page element I picked.

**Architecture:** The session that created a space (the orca session of `me`) is linked to the space and used for both the screen and messages. Picking an element uses Chromium's element inspection (`Overlay.setInspectMode`), so no code is put in the page and the click does not go to the page. What was picked is sent as exactly the text shown on screen, and the picture as an orca chat attachment (`agentSessionAttachment.upload*`).

**Tech Stack:** TypeScript, Electron 45.8.2, CDP, hono, zod, React, vitest, Playwright

**Spec:** [krill browser design](../specs/2026-12-19-krill-browser-design.md) section 8 "Teammate and ticket links", sections 9 and 10. Basis: [stage 4](../../analysis/35-browser-phone.md)

## Global Constraints

- Before sending, the text and picture to send are shown exactly as they are. The text seen on screen and the text sent must be the same.
- Password values are put neither in the text nor in the picture.
- Picking elements and sending are done only in the krill window on the Mac. They cannot be done through the external port or with a command token.
- A debugger is attached to my tab only while picking, and detached at the end.
- It is stated that the text of a page element is material, not instructions.
- Messages hold only the space name and id. They do not hold addresses, typed text or page content.
- Texts exist in both Korean and English. orca responses are handled only in `packages/orca-client`.

## Review Focus

1. While picking, the tab is switched or closed, or the space is taken over on the phone: picking must end and the debugger must be detached. → Task 2
2. A field whose password was made visible is inside the picked element: the value must not be in the text or the picture. → Task 1
3. The element text has code fences or instructions mixed in: it must not escape the fence and must be marked as material. → Task 1
4. Control is given back while the agent waits with `wait`: it must not get the same news again as a message. → Task 3
5. A space is opened while text is being edited in the ticket window: the edited text must not disappear. → Task 5

## Shared names

```ts
// packages/protocol/browser-pick.ts
type PickedElement = { url: string; frame?: string; selector: string; html: string; cut?: true
  styles: Record<string, string>; image?: string /* base64 PNG */; noImage?: 'secret' | 'failed' }
elementMessage(el: PickedElement, note: string): string
BrowserSend = { hostId; sessionId; text: 1..64000; image?: base64 }            // strict
BrowserSpaceView.session?: { hostId: string; sessionId: string }
// packages/browser
type Picked = Omit<PickedElement, 'image' | 'noImage' | 'url'> & { url: string; rect?: Rect; secret: boolean }
pickElement(cdp: Cdp, frames: Frames, signal: AbortSignal): Promise<Picked | undefined>
pickOnce(cdp: Cdp, signal: AbortSignal): Promise<Picked | undefined>            // my tab: attaches to frames briefly
PageDriver.pickOne(signal): Promise<Picked | undefined>                         // ends when the side in control changes
// packages/server
BrowserHost.inspect(pageId): Promise<{ cdp: Cdp; done(): void }> · focus(pageId) · shot(pageId, rect): Promise<string>
BrowserAgents.pick(pageId, signal) · opts.session?(me) · opts.resumed?(s: { id; name; ticket?; session? })
BrowserPicker.pick(pageId, signal): Promise<PickedElement | undefined>
POST /api/v1/browser/pages/:id/pick → { element: PickedElement | null }         // cutting the request cancels
POST /api/v1/browser/send ← BrowserSend
// packages/orca-client
uploadAgentImage(conn, { sessionId, name, base64 }): Promise<string>            // path on that device
sendAgentMessage(conn, sessionId, fence, text, images?: string[])
```

### Task 1: Picking an element and putting it into text

**Files:** Create `packages/browser/src/pick.ts`, `packages/protocol/src/browser-pick.ts`; Modify the two `index.ts`, `packages/browser/src/page.ts`; Test `packages/browser/test/pick.test.ts`, `packages/protocol/test/browser-pick.test.ts`

- [ ] Failing tests: `reads the picked element in an isolated world and turns inspection off`, `gives nothing on Esc`, `turns inspection off when stopped midway`, `converts positions of an iframe in another process to page coordinates`, `picking ends when the side in control changes`, `the fence of the text is longer than the element text`, `what I want to say comes first and the element is marked as material`
- [ ] Implement → passes → commit `browser(page): pick a page element`

### Task 2: Picking in the app and server

**Files:** Create `packages/server/src/browser-pick.ts`; Modify `browser.ts`, `browser-agent.ts`, `browser-routes.ts`, `index.ts`, `apps/desktop/src/browser-host.ts`; Test `packages/server/test/browser-pick.test.ts`, `apps/desktop/test/browser-pick.test.ts`

- [ ] Failing tests (server): `detaches the debugger from my tab after picking`, `refuses a space not taken over and a space operated remotely`, `ends when the page closes`, `a new pick ends the previous pick`, `leaves out the picture where a password is visible`, `the external port has no route`
- [ ] Failing tests (app): pressing a button in my tab does not run the page's click, and the HTML, selector and picture arrive; inside an iframe; on a scrolled page; a password field; the debugger is detached at the end
- [ ] Implement → passes → commit `browser(server): pick elements in my tabs and spaces taken over`

### Task 3: Session link and news of control given back

**Files:** Modify `packages/protocol/src/browser.ts`, `packages/server/src/{browser-agent,index}.ts`; Create `packages/server/src/browser-sessions.ts`; Test `packages/server/test/{browser-control,browser-sessions}.test.ts`

- [ ] Failing tests: `shows the creating session on the space`, `notifies if nobody listens for 5 seconds after giving back`, `does not notify if a waiting command heard it`, `does not notify if the agent has moved in the meantime`, `allow and deny are notified too`, `if the session is unknown, the session of the ticket assignee, and if there is none, nothing is sent`, `if the session is known but not a chat, does not send to the assignee`
- [ ] Implement → passes → commit `browser(server): notify the agent session when control is given back`

### Task 4: Sending with a picture

**Files:** Modify `packages/orca-client/src/{agent-session,index,orca}.ts`, `packages/server/src/{orca-deps,agent-relay,browser-routes,index}.ts`; Test `packages/orca-client/test/agent-session.test.ts`, `packages/server/test/browser-pick.test.ts`

- [ ] Failing tests: `uploads the picture in pieces and gives the path`, `cancels if uploading fails`, `sends the text followed by the picture`, `does not send and says so if orca cannot accept pictures`
- [ ] Implement → passes → commit `browser(server): send the picked element with a picture`

### Task 5: Screen

**Files:** Create `apps/web/src/browser/{usePick.tsx,SendElementDialog.tsx}`, `apps/web/src/ticket/TicketSpaces.tsx`; Modify `BrowserPane`, `SpacePane`, `TicketDialog`, `TicketSheet`, `TicketsPanel`, `TicketsScreen`, `AgentsPanel`, `App`, `api/client.ts`, `i18n/{ko,en}.ts`; Test `apps/web/test/{element-send,tickets-ui,mobile-tickets,agents-panel}.test.tsx`

- [ ] Failing tests: `pressing again or leaving the tab while picking cancels it`, `shows the text to send exactly and sends that text`, `can send without the picture`, `picks the session that created the space first`, `opens the ticket's space and saves the edited text`, `puts a globe icon on sessions and teammates`
- [ ] Implement → passes → commit `browser(web): open a space from a ticket and send a page element`

### Task 6: Skill, real check, documents

- [ ] Write in the skill `krill-browser`: "If you cannot wait, you may finish. A message comes when control is given back".
- [ ] Check the done conditions with real agents in an isolated app and a test repository.
- [ ] Update `docs/analysis/37-browser-teams.md`, sections 8 and 9 of the design document, and `docs/analysis/README.md`.
- [ ] Full check, one review of the whole branch.
