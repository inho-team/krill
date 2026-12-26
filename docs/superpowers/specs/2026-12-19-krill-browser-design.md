# krill browser design

- Date: 2026-12-19
- Status: approved (user, 2026-12-19). To be revised with the results of stage 0
- Parent design: [krill design](2026-12-18-krill-design.md)
- Related designs: [krill commands and skills](2026-12-19-krill-cli-tickets-design.md), [simulator and emulator pane](2026-12-19-krill-emulator-design.md)
- Sources: [ego-lite analysis](../../analysis/08-ego-lite.md), [mockup spec](../../analysis/01-design-mockup.md) sections 4.3 and 5.4

## 1. Intent

Build a browser that people and agents use together, directly inside krill. It follows ego-lite's approach (spaces just for agents, handing control back and forth, running a script in one go, reading pages as text) but does not install or connect to the ego-lite app (user decision). On top of that it adds what ego-lite lacks: members, tickets, Needs you and phone access.

## 2. Goals, non-goals, anti-goals

**Goals**
- I browse the web in a browser tab in the center pane.
- Several agents use the browser at the same time, each in its own space, without touching my tabs, mouse, keyboard or clipboard.
- I can take control of a space and give it back at any time. An agent stuck at a sign-in or verification hands over to me.
- After I sign in once in the krill browser, the spaces I allow use that sign-in.
- **Google sign-in must work** (user decision). Signing in to other sites should also work as in a normal browser, and where it does not, the cause is identified.
- On the phone, I can watch an agent space and take over to control it.

**Non-goals**
- Using ego-lite, Chrome or the orca browser as the engine
- Modifying the Chromium engine
- Evading automation detection, solving CAPTCHAs automatically
- Within the five stages of this design: importing Chrome data, extensions, a password manager, opening `localhost` on another device, use by agents on other devices, a desktop app for Windows

**Anti-goals (count as failure even if everything runs)**
- Even one agent action reaches the page while I am in control.
- My sign-in is used in a space or on a site I did not approve.
- `krill browser` can read or delete the whole cookie store.
- The page has changed, but an old element number presses the wrong thing.
- Pages stay in memory after their space is closed.

## 3. Approach

| Approach | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| **A. Build directly on krill's Electron Chromium** | Already in the app. krill enforces spaces, control and approvals. ego-lite's public code (TypeScript, MIT) can be ported | The closed parts of ego-lite (spaces, page reading) have to be built new | **Chosen (user)** |
| B. Connect to the ego-lite app | Finished spaces and page reading are available right away | Needs a separate install and depends on a closed app | Excluded (user) |
| C. Use the orca browser | Control and screencast commands already exist | orca decides how spaces and control behave | Excluded (the user decided on our own module) |

Pages are shown with Electron's `WebContentsView` (my call). A `<webview>` belongs to the krill window, so closing the window also destroys the page. krill stays in the tray after its window closes, so agents' pages have to stay alive too.

## 4. Concepts

| Name | Meaning |
| --- | --- |
| **Space** | A group of browser tabs. Its owner is me or an agent |
| **Page** | One tab in a space. Called `p1`, `p2`, and numbers are never reused |
| **Control** | Who can operate the space right now |
| **My browser** | The space my tabs belong to. Agent commands cannot target it, and it does not appear in lists |

The name overlaps with Spaces in the left panel (devices, repositories, worktrees), so the screens say "browser space" (my call).

### 4.1 Control states

| Now | What happened | Next |
| --- | --- | --- |
| `agent` | The agent handed over, asked for sign-in approval, or asked for a permission | `waiting` |
| `agent`, `waiting` | I took control or took over | `user` |
| `waiting` | I allowed it | `agent`. What was allowed is applied |
| `waiting` | I denied it | `agent`. The agent gets a `denied` error and the space stays |
| `user` | I gave it back | `agent` |
| all | Ended | `closed` |

- Agent actions run only in `agent`. In `waiting` and `user`, even reading the page is refused, because it could reveal what was typed on a sign-in screen.
- **Only I can give control back.** There is no command for an agent to take it back on its own.
- When control changes, the action in progress is cancelled and the queue is emptied. Actions already finished are not undone, and the agent is told the results up to that point.
- Right before every input, the server checks the state and the control generation number again. It does not check only once at the start of a script.
- After control is given back, all earlier element numbers become invalid and the page has to be read again.

### 4.2 Life of a space

- When the agent finishes, the space is closed. With `--keep`, the pages stay and control passes to me.
- Space ids are values that are hard to guess. `list` shows only spaces of the same ticket or the same agent session. This prevents using another agent's space by mistake.
- Each agent space has at most 5 pages, and at most 4 agent spaces can have pages loaded. I can have at most 20 tabs (my call, can be changed in settings). Beyond that, existing ones are not closed; the new request is refused with a reason.
- If there is no command for 30 minutes in the `agent` state, the pages are unloaded and only their addresses kept (my call). The next command opens them again. Anything being typed is lost, and the result says that the page was reopened. Pages are not unloaded in `waiting` or `user`.
- Quitting krill ends agent spaces. After a restart they show as "Interrupted" in the list and do not resume by themselves. For my tabs, only the addresses are restored.

## 5. Structure

```text
agent ─ krill browser ─► /cli/v1/browser ─┐
                                           ▼
krill window, phone ─ /api/v1 (HTTP, WS) ─► krill server: browser service
                                  spaces · control · approvals · records
                                           │ BrowserHost
                                           ▼
                        apps/desktop: WebContentsView · sessions · CDP
```

| Location | Responsibility |
| --- | --- |
| `packages/browser` (new) | Reading pages, element numbers, finding, waiting, clicking and typing. It does not know Electron and only receives a CDP channel. Holds the code ported from ego-lite and `NOTICE.md` (pinned commit `aa6659cf86bb3e0e16625baa1d5785bbad0e38f5`) |
| `packages/server` | The single source of truth for spaces, control, approvals and records. API for commands, screens and phones. A `BrowserHost` interface is injected (the same way as `OrcaDeps`). Without it, the answer is "the browser cannot be used in this environment" |
| `apps/desktop` | Implements `BrowserHost`: creating, placing and closing pages, cookie stores, permission windows, downloads |
| `packages/protocol` | Spaces, pages, control states, input, error codes (zod) |
| `packages/cli` | The `krill browser` command and running scripts |
| `apps/web` | Browser tabs, space list, approval cards, mobile screens |

CDP is used only inside the app through Electron's `webContents.debugger`. No remote debugging port is opened.

### 5.1 Showing pages inside the krill window

- The web UI reports the position and size of the page area through preload, and main puts the `WebContentsView` there. main checks that the caller is a krill screen.
- Native views are drawn above the web UI, so they cover menus and dialogs. When something that overlaps opens, a still image of the page is shown instead, and the page comes back when it closes.
- Agent spaces keep working when the window is closed or another tab is in view. Pages that are not visible are attached to a window that is transparent and does not take clicks. The screencast does not work in a window that is not shown ([stage 0 results](../../analysis/26-browser-probe.md)).
- Input sent before the first paint disappears without an error. After opening a page, make it paint once before sending input.
- krill opened in a normal browser and on the phone shows only agent spaces, through the screencast (section 5.2). My tabs are used in the desktop app and in a phone app whose admin lock is released (user decision 2026-12-25, [remote parity design](2026-12-20-krill-remote-parity-design.md), section 7).

### 5.2 Phone screencast

- JPEGs from CDP `Page.startScreencast` are sent as krill WebSocket binary. It is on only while a screen is watching.
- Only the latest frame waits for each screen, so a slow phone does not make server memory grow. The video format and queue are shared with the emulator pane. Whichever is built first provides the shared code.
- Phone input is accepted only while I am in control. Touch, scroll, text, back and reload are supported.
- Taking over from the phone changes the page to phone width, and giving it back restores the original size. When the desktop and phone watch together, the size follows whoever acted last (my call).
- Dropdowns, date pickers and alerts are not shown on the Mac but asked on the screen in control. Uploading files works only on the Mac.
- The existing device cookie authentication is used as is. Removing a device also cuts off its screencast and input right away.

## 6. How agents use it

### 6.1 Commands

```text
krill browser create --name "Plan research" [--ticket KRL-12] [--login example.com] [--json]
krill browser list [--ticket KRL-12] [--json]
krill browser run <space> [--file file|-]
krill browser login <space> example.com
krill browser handoff <space> --reason "Sign-in needed"
krill browser wait <space> [--timeout 90]
krill browser finish <space> [--keep]
krill skills get krill-browser
```

Exit codes and error output are the same as for the ticket commands. In addition, 3 means "the user is in control, or it is waiting for approval". `wait` ends with 3 when time runs out and can be called again.

### 6.2 Scripts

```js
const page = await space.newPage('http://localhost:5173')
await page.fill('loc=role:textbox[name=Name]', 'krill')
await page.click('loc=role:button[name=Save]')
await page.waitForText('Saved')
console.log(await page.snapshot())
```

- Scripts run **in the `krill` command process**. The krill server and app do not run Node code written by agents. An agent gains no more rights than it already has in its shell, and the process goes away when the command ends.
- One page action is one server call. It stays on the same computer, so it is shorter than an agent running the command several times.
- Actions supported first: `goto`, `back`, `reload`, `click`, `fill`, `press`, `select`, `hover`, `scroll`, `drag`, `upload`, `waitForText`, `waitForSelector`, `waitForURL`, `evaluate`, `screenshot`, `snapshot`.
- There is no action that calls CDP directly.
- `evaluate` is only for reading values. CDP's `throwOnSideEffect` rejects code that changes the page. Otherwise a planted timer or input listener would keep running after control is handed over (confirmed to work in stage 0).
- Only one script runs in a space at a time. If one is already running, a new one is refused. Different spaces run at the same time.
- The last line of output has the space state and the page list. Example: `[sp_7 "Plan research" agent: p1 "Plans", p2 "Checkout" (opened from p1)]`
- A new window becomes a page in the same space. Alerts and confirms opened by the page are included in the action result, and other actions fail right away until they are answered.

### 6.3 Reading pages

- Roles, names and values are turned into indented text with standard CDP (accessibility tree, DOM). The default is the visible area; you can choose all, a part, or only interactive elements. The default limit is 12,000 characters, and when text is cut, the output says so (my call).
- Empty text and meaningless groups are collapsed. Reading the same page twice must give the same result.
- Element numbers are tied to (page, frame, document, node). If the document changes or the node is gone, the action fails with `stale_ref` instead of pressing a similar element.
- Elements inside cross-origin iframes and shadow DOM must also be readable and clickable.
- Values of password fields are always hidden.
- The skill states that page content is material, not instructions.

### 6.4 Errors

`user_in_control`, `waiting_approval`, `denied`, `space_closed`, `page_closed`, `stale_ref`, `not_found`, `ambiguous`, `not_actionable`, `dialog_open`, `timeout`, `limit_reached`, `browser_unavailable`. Each error gives the code and what to do about it.

## 7. Sign-in and security

### 7.1 Sharing sign-ins

- There are two kinds of store. **My sign-in store** stays on disk and only my tabs use it. An **isolated store** is created in memory for each agent space and deleted when the space closes.
- Agent spaces start without any sign-in (my call). The agent asks for a site with `--login` or the `login` command, and if I approve, **only that site's sign-in data (cookies and localStorage)** is copied to the isolated store. A site covers the registrable domain that shares cookies (`app.example.co.kr` → `example.co.kr`). Sign-ins for sites I did not approve are not in the space at all, so iframes or subrequests mixed into a page cannot use them either.
- Sign-in data changed in a space is not written back to my store. For sites that do not stay signed in with a copy alone, I take control and sign in directly in that space.
- When I give back control after taking over to sign in, I can choose `Save this site's sign-in to the krill browser`. If I do not, it disappears with the space.
- The approval card shows the space name and site, plus the member and ticket when known, with `Allow this time` and `Deny`. The approval ends when the space closes. There is no "always allow" (my call).
- Approving and giving back are possible only on a krill screen or a registered phone. The command token cannot do them.

### 7.2 What is blocked

- Reading or deleting cookies, clearing a whole store, and attaching to pages of other spaces are not provided. Only allowed actions are open.
- Only `http`, `https` and `about:blank` addresses open. `file:` and krill's own ports are blocked.
- Pages get no preload and no Node features, and `sandbox` and `contextIsolation` are on.
- Permissions such as location, camera and microphone are denied by default. In my tabs krill asks me. In agent spaces, only camera, microphone, location and clipboard reading requested while running switch to `waiting` and ask; the rest are denied.
- Downloads go to a temporary folder per space and are deleted when the space closes. They are not opened or run automatically. Downloads in my tabs go to the Downloads folder.
- The command token is the ticket design's `cli.json`. Only `/cli/v1/browser` is added to its allowed paths, and it is not opened on the external port.

### 7.3 Records

Each space keeps up to the latest 500 entries of time, action kind, site (up to the host of the address) and result (my call). Typed text, full addresses, page content and screens are not recorded.

### 7.4 Limits

- In a space where I approved a sign-in, the agent can do whatever I can do on that site. With `evaluate` it can also see values the page can read (for example, cookies that are not `httpOnly`). The approval card says this in plain words.
- Approvals and control apply to agents that use `krill browser`. They cannot stop an agent with shell access from going after krill's files or processes directly. The member and ticket labels are for telling things apart, not proof of identity.
- The screen token is passed through preload IPC instead of a launch argument (changed in `61b505b`).
- My sign-ins are kept in memory, and krill saves cookies and localStorage to a single file encrypted with a keychain key only krill uses (`safeStorage`). Electron's cookie encryption setting is not used, because every app uses a key with the same name and it would collide with other apps' keys. With the current adhoc signature, macOS shows a confirmation window once at the first read after a reinstall. If it is ignored or denied, krill still works without the sign-ins, and the saved file stays (stage 3).
- A profile with extensions turned on is an exception. Electron runs extensions only in disk sessions, so cookies and site data are kept on disk without encryption. It is off by default, and the screen says so before it is turned on. Turning it off moves the sign-ins back to memory, and the files left on disk are deleted the next time the app starts (2026-12-25).
- Sites that keep the sign-in only in IndexedDB can be neither saved nor shared.
- Some sites may refuse sign-in from Electron. The User-Agent is not disguised as Chrome; the cause is shown instead. According to the orca docs, Google refuses apps that imitate Chrome and accepts the Electron default with only the app name removed. With an account that does not exist, the refusal screen did not appear. The user confirmed that a real Google account works by signing in directly in my tab (2026-12-19).

## 8. Screens

Layout, sizes and colors follow mockup sections 4.3 (desktop) and 5.4 (mobile). Parts not in the mockup are built with its tokens and shown at review. All copy exists in Korean and English.

```text
Desktop · agent space
┌──────────────────────────────────────────────────────┐
│ ←  ↻  http://localhost:5173/wiki   ● Seoha is driving [Take over] │
├──────────────────────────────────────────────────────┤
│                      page                             │
└──────────────────────────────────────────────────────┘
While I am in control:  ● You're driving  [Give back to Seoha]
```

- `Browser` in the `+` menu (`⌘⇧B`) opens my tab. I type straight into the address bar.
- When an agent creates a space, my screen does not change. It appears in the "Browser spaces" group in the Agents panel on the left, and clicking it opens the space as a tab. If the session it belongs to is known, that agent's entry also gets a globe icon. Closing the tab does not close the space.
- While an agent is working, the page shows a cursor and a short description. If I click the page then, no input goes in and krill points me to `Take over`.
- When a space becomes `waiting`, it adds to the Needs you count in the header and on mobile, and pressing it goes to that space. Phone push is connected in the web push bundle.
- On the phone, `Take over` and `Give back` sit next to the mockup's bottom label (`Seoha is driving`).
- Opening `localhost` from a worktree on another device shows "This opens localhost on the local Mac".

### Linking members and tickets

- The session is found through the orca environment variables of the agent's shell (confirmed in stage 0). If it is not found, krill shows the member assigned to the ticket, and without a ticket only the space name.
- With `--ticket`, the member assigned to the ticket is shown on the space, and the space can be opened from the ticket.
- If I give back control or answer a request and for 5 seconds the agent is neither listening with `wait` nor acting, krill sends a message to the chat that created the space. If that session is not known, it goes to the chat of the ticket's member. Without a chat, only the agent's `wait` ends.
- **Send page elements:** I pick an element, write what I want to say and choose one open agent session, and krill sends the address, part of the element's HTML, its main styles and a cropped capture together. It shows the content before sending. Password values are left out. On the phone, I pick one element at the spot I press on the page I control (an agent space or a borrowed tab of mine). The phone sends only the position, and the server finds and captures it with CDP, so no input reaches the page while picking. Collecting several elements or drawing works only in the Mac window.

## 9. Build order

Each stage is planned separately, and the next begins after installing and using the current one.

| Stage | Content | Done when |
| --- | --- | --- |
| **0. Test** (throwaway code) | Check the six items below | Results are recorded in `docs/analysis/` and the design is corrected |
| **1. Tabs and spaces** | My tabs, isolated spaces, layout, lifetime | I can browse in my tab, a test space survives closing the window, and closing the space removes its page processes |
| **2. Reading and acting** | `krill browser`, scripts, page reading, skill | Claude and Codex save a form on a test page at the same time, each in its own space |
| **3. Control and sign-in** | Take over and give back, approvals, sign-in sharing | Taking over mid-run lets no further input in, and only the approved space is signed in |
| **4. Phone and Needs you** | Screencast, phone control, notification count | I finish a sign-in the agent handed over on the phone, give back control, and the agent continues |
| **5. Members and tickets** | Labels, messages, sending page elements | I open a space from a ticket, and an agent receives the element I picked and fixes it |

Stage 2 needs stage 1 of the ticket commands (`packages/cli`, `cli.json`) first. Up to stage 1 there is no screen to create agent spaces, so test code checks it. In stage 2 there are no approvals or control yet, so `--login`, `login`, `handoff`, `wait` and `--keep` are refused, and spaces are only viewed as a picture taken every 0.5 seconds (results: `docs/analysis/29-browser-agent.md`).

Stage 3 opened all of the commands above (results: `docs/analysis/33-browser-control.md`).

Stage 5 results: `docs/analysis/37-browser-teams.md`.

**To check in stage 0**
1. Do clicking, reading, screenshots and the screencast work in a `WebContentsView` whose window is closed or covered? If not, attach it to a hidden window.
2. Can standard CDP alone read iframes, shadow DOM and long pages correctly? The bar is to find every interactive element on the test page, press the right one, and read a page with 1,000 elements within 1 second (my call).
3. Do Google sign-in (direct sign-in and the "Sign in with Google" popup) and sign-in on other representative sites work in Electron, and does copied sign-in data work in an isolated space? The user signs in personally. Look at cookie encryption too.
4. How much memory do 1 space and 4 spaces add? The result sets the limits in section 4.2.
5. Does the read-only restriction of `evaluate` block timers, input listeners and network requests while allowing plain value reads? If not, drop `evaluate`.
6. Can Claude and Codex learn their own session from their shell?

If item 2 falls short, only stage 1 can go ahead, and stage 2 starts after choosing another method. The real Google sign-in in item 3 is checked before stage 3, and stage 1 starts first (user decision, 2026-12-19). If it does not work, stage 3 does not start and the direction is decided again with the user.

## 10. Verification

- **Unit:** control state transitions, control changing during an action, invalidating element numbers, address limits, approve, deny and expire, copying only approved sites, hiding passwords.
- **Real Electron:** checked with test pages in the repository (forms, iframes, shadow DOM, new windows, alerts, downloads, a mock sign-in). No reliance on external sites.
- **Concurrency:** while 4 spaces act at once, none of them changes another's pages or cookies, or my focus and clipboard.
- **Security:** try to approve, give back and read cookies with the command token and check that all are refused, and check that the external port has no command path.
- **Phone size (390×844):** take over, input, give back, slow connection, device removal.
- Tests use a temporary user data folder. They do not use the real sign-in store.

## 11. Left to the builder

- Which files to port from ego-lite. Code that depends on the closed app, such as spaces and bindings, is not ported.
- The detailed methods of `BrowserHost`, the format between the command and the server, the space id format.
- When to swap in the still image, the cursor shape, copy not in the mockup.
- Time constants: action time limits, screencast speed and quality.
