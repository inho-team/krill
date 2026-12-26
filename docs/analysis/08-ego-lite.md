# ego-lite analysis

Base commit: `citrolabs/ego-lite@aa6659cf86bb3e0e16625baa1d5785bbad0e38f5`

Paths are relative to `docs/references/ego-lite/`.

## Five-line summary

1. This repository does not contain the browser. Only **`ego-browser`, a CDP automation SDK in Node.js (TypeScript), and an agent skill package** are public. They run on the `globalThis.ego` bindings injected by "ego lite", a closed Chromium-based app (`AGENTS.md:5-7`). The browser is distributed as a separate free binary (`README.md:157`).
2. Agents work in "Rounds". They send one JS script in the form `ego-browser nodejs <<'EOF' … EOF` and run several actions at once. They understand a page through a text Snapshot based on accessibility roles and `[ref=N, loc=…]` references (`package/ego-browser/skill-body/SKILL.md:57-64,197-219`).
3. The central concept is the **Task Space**. It is a workspace for agents in the same browser, with ownership (agent/user), handing over (`handOff`), taking back (`takeOver`) and ending (`finish`). **The cookie store is shared with the user per profile**, so this isolates "tabs and control", not credentials (`skills/ego-browser/references/clearing-state.md:3`).
4. The performance claims rest on a single benchmark image made by the vendor, without raw data (`README.md:122-130`). **There is no claim about memory at all.** On the contrary, the documents say that `ego-browser nodejs` calls run in "one long-lived Node process" (`docs/local-runtime-development.md:74-80`), which conflicts with krill's "no resident helper processes".
5. The repository contents are MIT and can be reused, but as TS/Node code they cannot be used directly in krill (Rust). **The design concepts are worth taking**: the model of space ownership and handover, the lifetime rules for refs, stable error codes, the status line at the end of a Round, and the warning about clearing a whole profile.

---

## 1. What it is, tech stack, components

### Nature of the repository: the only real source is the SDK

- There are 234 tracked files. The real source is about 26,000 lines of TS (including tests) under `package/ego-browser/src/`. The rest is skill documents, READMEs in 9 languages, install scripts, plugin manifests and real-browser E2E cases (`package/ego-browser/scripts/real-browser-e2e/cases/*.mjs`).
- The binary is not in the repository; there are only CDN links (`README.md:10-12`, `skills/ego-browser/scripts/install.sh:7-8`).
- What is closed is stated in `AGENTS.md:5-7`: "drives the ego lite browser through `globalThis.ego` bindings (provided by the closed-source ego lite app)… This repo contains the open-source harness and the agent skill package — **not** the browser itself."

### Components

| Component | Location | Nature |
|---|---|---|
| ego lite browser | Closed | Chromium fork (assumption). The evidence is the non-standard CDP domain `egoAutomated.enable` (`package/ego-browser/src/browser-runtime.ts:1204`, `package/ego-browser/skill-body/SKILL.md:603-607`), the `--enable-features=SnapshotSubtree` flag (`docs/native-bindings-api.md:386-387`) and snapshots made inside the engine (`README.md:98`) |
| `ego-browser` native launcher | `…/ego Framework.framework/Versions/Current/Helpers/ego-browser` in the app bundle (`package/ego-browser/scripts/real-browser-e2e/ego-browser-cli.mjs:4`) | Provides subcommands such as `ego-browser nodejs`, `skill` and `upgrade`. Injects `globalThis.ego` into the Node environment on the browser side |
| SDK (this repository) | `package/ego-browser/` | ESM, Node 22+ (`AGENTS.md:66`). The only runtime dependency is `acorn` (`package/ego-browser/package.json`). The app bundles the build output `dist/out/index.js` (`docs/ego-browser-skill-command.md:19-41`) |
| Entry Skill | `skills/ego-browser/SKILL.md` | A thin skill that says only "run `ego-browser skill` first" (`:12-20`) |
| Usage guide | `package/ego-browser/skill-body/SKILL.md` | The actual instructions, versioned with the SDK. Printed by the launcher |
| Plugins | `plugins/ego/` | Skill registrars for OpenCode (`plugins/ego/index.js:9-45`) and Cordis/dsh (`plugins/ego/dsh/src/index.js:84-89`). There are marketplace manifests for Claude/Cursor/Codex too |

- **There is no MCP server.** All integration is by skill and CLI heredoc.
- **Platforms:** macOS (arm64, x64) and Windows x64; Linux is only on the roadmap (`README.md:43`). The guide for Windows has separate workarounds for PowerShell/cmd (`package/ego-browser/skill-body/SKILL.md:80-113`).
- **Distribution:** direct DMG/EXE installation, `npx skills add citrolabs/ego-lite`, or asking an agent to install it (`README.md:45-77`).
- Every time the app starts it copies the Entry Skill in if `~/.agents/skills/ego-browser` is missing (`docs/ego-browser-skill-command.md:85-97`).
- On first run it asks whether to migrate Chrome data (sign-ins, cookies, extensions, bookmarks) (`README.md:77`).

### Process model: the documents contradict each other

- **Described as long-lived:** "ego lite runs every `ego-browser nodejs` call in one long-lived Node process" (`docs/local-runtime-development.md:74-80`, `package/ego-browser/scripts/real-browser-e2e/ego-source.mjs:4-8`). It warns that polluting `process.env` spreads to calls of other agents, and that E2E should therefore not run at the same time as other agents.
- **Described as short-lived:** "the host runs each heredoc in a fresh short-lived process" (`package/ego-browser/src/index.ts:112`, `package/ego-browser/src/output-sink.ts:19-20`).
- **Described as both:** `package/ego-browser/scripts/real-browser-e2e/cases/page-default-screenshot-path.mjs:2-3` says "one long-lived Node process and reloads the SDK per run".
- **Interpretation (assumption):** recent app builds reload the SDK for each run in one resident Node context, and the short-lived description looks like a remnant of the earlier structure. The requirement in `docs/native-sdk-lifecycle-requirement.md:3-20` to "call `disposeEgoSdk()` when unloading/replacing the embedded Node context" also supports a resident context.

## 2. How agents drive the browser

In this section, `SKILL.md` means `package/ego-browser/skill-body/SKILL.md`, and source files are relative to `package/ego-browser/src/`.

### 2.1 The "code-based" Round model

- Instead of calling commands one at a time, the agent writes several steps as one JS script and sends it (`README.md:95,99`).
- The SDK wraps the code from stdin in an `AsyncFunction` and runs it with helpers injected as arguments (`run.ts:89-119`). For syntax errors, acorn recovers and shows the line and column (`run.ts:121-151`).
- Output is buffered and emitted all at once when the script ends. On a hard stop the buffer is discarded (`run.ts:107-118`, `output-sink.ts:15-20`).
- The guide states rules for Rounds: "put the action, waiting for its result and the snapshot in one Round, and print the snapshot last", "do not use a screenshot for what a snapshot can tell you" (`SKILL.md:136-147`).
- Variables disappear between Rounds, and only spaces, tabs and Page labels (`p1`, `p2`) remain (`SKILL.md:117-134`).
- **Round status line:** the last line of each Round's output has the state of the spaces used and the list of Pages (`SKILL.md:149-167`, `round-status.ts`). Example: `[7 "trip" ready: p1 "Flights", p3 "Seat map" (new from p1); 9 "notes" finished: p2 "Sign in" (user)]`. The states are `ready`, `user_control`, `finished` and `closed`.

### 2.2 API surface

- **TaskSpace:** `page(label)`, `userPage()`, `pages()`, `tabs()`, `newPage()`, `waitForControl()`, `handOff()`, `finish({keep})`, `cdp()`(`SKILL.md:473-480`).
- **Page:** a subset similar to Playwright (`SKILL.md:482-492`). The guide warns "This is not Playwright" and states that `locator()`, `getByRole()` and others do not exist (`SKILL.md:21-26`).
  - Navigation: `goto`, `waitForURL`, `waitForSelector`, `waitForFunction`
  - Actions: `click`, `fill`, `selectOption`, `hover`, `dragAndDrop`, `setInputFiles`, `waitForFileChooser`
  - Mouse and keyboard: `mouse.*`, `keyboard.*`
  - Page code: `evaluate`, `fetch`, `cdp`
- **Lower native bindings** (`docs/native-bindings-api.md`):
  - Spaces and profiles: `listProfiles`, `createTaskSpace(name, profileId?)`, `claimTaskSpace`, `listTaskSpaces`
  - Tabs: `createTab`, `listTabs`
  - Observation and control: `snapshot(options)`, `handOffTaskSpace`, `takeOverTaskSpace`, `setAgentTaskState`, `animationHighlightMouseToPosition`
  - CDP: `sendCDPMessage`, `onCDPMessage`
- `help()` parses the JSDoc of the built bundle with acorn and prints it (`AGENTS.md:24`). The single source for the public API is `public-api-schema.ts`.

### 2.3 Snapshot format

- The browser engine makes it directly (`README.md:98`). The options are `scope` (`full_page`, `only_within_viewport`, `subtree`), `interactiveOnly`, `includeActionMarks`, `includeStableLocator` and `maxResultLength` (`docs/native-bindings-api.md:334-384`).
- The result is `{content, refs:[{backendNodeId, role, name, loc?}]}` (`docs/native-bindings-api.md:392-406`).
- `content` is text that shows a tree with two-space indentation (`snapshot-result.ts:44-50`). Examples: `button "Second" [ref=2]`, `button [ref=3, loc=css:#confirm]`, `anchor [ref=6, url=https://…]` (`snapshot-result.test.mjs:36-105`).
- Node names are accessibility roles and are used as they are in `loc=role:` locators (`SKILL.md:208`).
- The SDK default captures only the viewport (`SKILL.md:214-217`). This appears to be meant to save tokens (assumption).
- Compression rules (`docs/native-snapshot-ref-requirement.md:3-25`): drop empty text, collapse unnamed containers with a single child, and keep meaningful nodes (iframe, canvas, svg, table cells). Capturing the same page twice must give the same result (idempotent).
- It requires actionable nodes inside iframes and OOPIFs to be distinguished by `refId` (unique within the snapshot) and `frameId` (`docs/native-snapshot-ref-requirement.md:39-72`), because `backendNodeId` overlaps between renderers.

### 2.4 Addressing elements

- Supported forms: `@21`, `ref=21`, `text=…`, `loc=css:`, raw CSS, `loc=role:<role>[name=…]`, `loc=href:`, `xpath=` (`SKILL.md:197-212`).
- Some Playwright syntax is accepted too: `:has-text`, `>> nth=N` (`SKILL.md:576-589`).
- **Ref lifetime model** (`AGENTS.md:21`): a v2 ref is an id assigned by the SDK and tied to one (frame, document, backend node). A partial snapshot is merged by node identity, and a full snapshot replaces the existing set. A missing ref requires a new snapshot (`page-ref-registry.ts`, `page-ledger.ts`).
- Refs are for short-term use, and it advises using `loc=` to find something again (`AGENTS.md:73`).
- Failures to resolve are divided into `transient` (can be retried) and `permanent`, and the wait loops rely on this distinction (`AGENTS.md:20,74`).
- For stable locators, **the browser must guarantee uniqueness**. It says that verifying again in the SDK took 75–89% of the snapshot time (`AGENTS.md:88`, `docs/native-snapshot-ref-requirement.md:74-91`).

### 2.5 Input, forms, screenshots

- **Clicks and keys:** it uses CDP `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent` (`driver/page-actions.ts:2034`, `driver/page-keyboard.ts:346`).
- **Before an action:** the target is scrolled into view automatically (`SKILL.md:239-240`). By default scrolling sends wheel events, which are trusted input, with a short deceleration, and switches to another path on failure (`driver/page-actions.ts:1577-1592`, `driver/scroll-motion.ts:22-29`). It also checks that the actual target is at the click point (the `event.isTrusted` check near `driver/pointer.ts:374,474`).
- **Agent cursor:** giving a pointer action a `label` of 3–6 words shows it next to the Agent cursor on screen (`SKILL.md:283-284`, `driver/pointer.ts:764-766` → `animationHighlightMouseToPosition`, `setAgentTaskState`).
- **Result of an action (receipt):** popups and JS dialogs that open right after an action are returned as a `receipt` (`SKILL.md:360-371`).
- **Paste:** `keyboard.paste()` does a native OS paste and then **restores the user's clipboard**. It starts a short-lived JXA (`osascript`) on macOS and PowerShell on Windows (`clipboard.ts:134-216`). If restoring fails, it gives a "do not retry" error (`clipboard.ts:31-40`).
- **Screenshots:** it says to use them only for cases like canvas, maps and rich editors, and coordinates are CSS pixels (`SKILL.md:249-273`).
- **Downloads and uploads:** temporary download files are deleted when the Round ends (`SKILL.md:391-408`).

### 2.6 Use of CDP

- Every CDP message goes through `ego.sendCDPMessage` (a JSON string). It passes **only when the ownership of the selected space is agent** (`docs/native-bindings-api.md:703-738`).
- It does not use the public debugging port 9222. It is a channel inside the app (assumption; no port is mentioned anywhere in the repository).
- The session cache TTL is 2 seconds, waiting for session setup 2 seconds, the response timeout 15 seconds, and the event buffer limit 10,000 (`browser-runtime.ts:8,25-29,414-419,670`).
- OOPIFs are attached with `Target.setAutoAttach` (flatten, all types), and targets that are not iframes are resumed and then detached (`browser-runtime.ts:38-46`).
- While a JS dialog is up, the renderer does not respond. It therefore allows only commands the browser process answers directly and fails the rest immediately (`browser-runtime.ts:47-55`).
- `egoAutomated.enable` hides page console events from CDP, **a device to avoid detection of automation** (`SKILL.md:603-607`). It appears to be related to the claim "Fewer CAPTCHAs" (`README.md:110`) in the README (assumption).

### 2.7 Task Space, isolation, concurrency

- **Spaces and ownership:** each space has an ownership (`agent`, `user`, `agentDelegatedToUser`; `SKILL.md:177-187`). For an agent to use a Space made by the user, `claimTaskSpace` is needed, and the documentation says "user approval required" (`docs/native-bindings-api.md:562-564`).
- **Handing over (hand-off):** when a sign-in, CAPTCHA or 2FA appears, the agent hands over with `handOff()` and ends the Round. When the user is done, it is taken back with `takeOverTaskSpace` (`SKILL.md:300-319`).
- **Control enforced by the browser:** when a permission prompt (location, camera, clipboard and so on) appears, the browser automatically switches the space to user control. Agent calls after that are refused with `EGO_TASK_SPACE_USER_IN_CONTROL` and a reason key (`location`, `manual_takeover` and so on) (`docs/native-bindings-api.md:276-327`). Raw CDP is blocked too (`docs/native-bindings-api.md:55-62`).
- **Ending:** `finish({keep:[]})` closes only Pages opened by the agent. If a user Page (`openedBy: unknown`) remains, the space is handed to the user (`SKILL.md:321-344`, `AGENTS.md:36-39`).
- **Concurrency:** it claims parallel runs such as "10 leads in 10 parallel Spaces" (`README.md:97`). Within a space it recommends at most 5 Pages, processed in parallel with `Promise.all` (`SKILL.md:290-295`).
- **Event isolation:** E2E verifies that network traffic of one tab does not disturb the network idle decision of another tab (`package/ego-browser/scripts/real-browser-e2e/cases/event-isolation.mjs`).
- **Weakness when running at the same time:** a long-lived Node process is shared, so global state such as `process.env` can mix between agents (`docs/local-runtime-development.md:74-80`).

## 3. Security and privacy model

- **Sharing the signed-in state is a design goal.** "the agent can always reach your real logins" (`README.md:35`). The profile is chosen when a space is made, and **user tabs and all spaces share the cookie store and HTTP cache of the same profile** (`skills/ego-browser/references/clearing-state.md:3`). As a measured example it says "3478 cookies across the profile, 1161 domains".
- **CDP is not limited in scope.** `page.cdp()` can call `Network.getAllCookies` or `Network.clearBrowserCookies` as they are, and it states that the entry point does not narrow the scope (`skills/ego-browser/references/clearing-state.md:21-25`). The only thing that prevents clearing a whole profile is **advice in the skill document** ("user approval"); there is no technical block (`skills/ego-browser/references/clearing-state.md:58-64`). In other words, an agent can read every cookie in the profile.
- **Boundaries the SDK and browser actually enforce:**
  - Space ownership and the user control state
  - Handing over to the user automatically when a permission prompt appears
  - Permissions are set only for the duration of the Round with CDP `Browser.setPermission`, and requests unrelated to the work are left `denied` (`package/ego-browser/skill-body/SKILL.md:535-550`)
- **Credentials:** it says "do not guess credentials" and to hand sign-ins over to the user (`package/ego-browser/skill-body/SKILL.md:31-33,306-308`). There is no password management and no use of an isolated profile by default.
- **Sandbox:** agent scripts run in Node with `new AsyncFunction` (`package/ego-browser/src/run.ts:97-102`). `node:fs` and `node:child_process` can be used through dynamic import (`package/ego-browser/skill-body/SKILL.md:508-511`). The structure therefore **runs arbitrary Node code with the privileges of the browser app process**. It may allow bypassing the shell sandbox on the agent side (assumption).
- **Install scripts:**
  - macOS: after downloading the DMG from the CDN, it removes the Gatekeeper quarantine attribute with `xattr -dr com.apple.quarantine` **without checking a checksum or signature** (`skills/ego-browser/scripts/install.sh:70-74,161,186-188`).
  - Windows: it checks for Authenticode signature and hash mismatches (`skills/ego-browser/scripts/install.ps1:333-357`).
- **Data collection:** it reports itself as "simple product signals" (`README.md:89`). The code is on the closed app side, so this cannot be checked.
- **Update notice:** the app checks for updates, and the SDK only prints a notice with a 500ms limit (`package/ego-browser/src/update-notice.ts:3-38`).

## 4. Performance and memory claims and their evidence, license

- **Speed and cost:** the only evidence for "47% to 63% faster" (`README.md:122`) is one benchmark image, `docs/assets/real-world-bench.jpg`. It ran 31 tasks with a single agent (pi) and a single model, and the grader was on the vendor side too (`README.md:130`). **The repository has no raw data, task list or reproduction script, so it cannot be verified.**
- **"The most powerful Snapshot":** there is no comparison data. The only real evidence in the repository is E2E cases that cover OOPIF, shadow DOM and nested iframes (`package/ego-browser/scripts/real-browser-e2e/cases/page-oopif.mjs`, `page-shadow-dom.mjs`, `page-snapshot-subtree.mjs`).
- **Memory:** there is no claim in numbers. There are a few limits (10,000 events, a limit on old ref records (`package/ego-browser/src/page-ref-registry.test.mjs:173`), "5 Pages or fewer; close leftover tabs because they take memory" (`package/ego-browser/skill-body/SKILL.md:290-295`)), but **the memory of Chromium itself and the cost of the resident Node process are not mentioned.**
- **"Experience accumulation (5x faster)"** is coming soon and has no implementation (`README.md:100`).
- **License:** the repository contents are MIT (`LICENSE:1-3`, Copyright 2026 CitroLabs). The browser binary is distributed separately and its license is not stated (`README.md:157`). krill **can refer to or port parts of the documents, design and code of this repository with the MIT notice.** As it is TS code, it has to be reimplemented in Rust, and features on the browser engine side (snapshots inside the engine, `egoAutomated`) cannot be taken.

## 5. What this means for the krill browser and browser-use design

### To take

1. **State machine for space ownership and handover**
   - Have the three states agent / user / agentDelegatedToUser, and claim, handOff, takeOver and finish(keep).
   - **While the user is in control, the daemon refuses agent commands** and returns a reason key (`docs/native-bindings-api.md:276-327`).
   - This decision is a shared runtime fact that the krill daemon API should own. It matches the principle "shared runtime facts go in the daemon API" in CLAUDE.md.
2. **Ref lifetime rules**
   - Tie a ref to (frame, document, backendNodeId); merge partial snapshots, replace on full snapshots, and treat a missing ref as a clear error.
   - Solve overlapping backendNodeIds in OOPIFs with a `refId` unique within the snapshot and a `frameId` (`docs/native-snapshot-ref-requirement.md:39-72`).
3. **Rules for compressed snapshot text and the idempotence condition** (`docs/native-snapshot-ref-requirement.md:3-25`). Limit tokens and memory with the viewport by default, `interactiveOnly` and `maxResultLength`.
4. **The `transient`/`permanent` distinction for failures to resolve**, and a stable list of `error_code` values (`docs/native-bindings-api.md:89-106`). It matches krill's rule "errors that let the user know the cause".
5. **A one-line status summary at the end of a Round** (space, state, Page labels, origin). It reduces calls in which the agent observes again.
6. **Popups and dialogs in the action receipt, and immediate failure of renderer commands during a dialog** (`package/ego-browser/src/browser-runtime.ts:47-55`). It removes waiting for timeouts.
7. **The principle "solve it in the engine/daemon instead of working around it in the SDK"** (`AGENTS.md:77-92`). It means not putting CDP round trips or re-verification for every call in the client, and it holds for krill's layers too.
8. **The list of CDP commands that affect a whole profile, with warnings** (`skills/ego-browser/references/clearing-state.md`). In krill it is better for **the daemon to block them by default** than to stop at advice in documents. See "To change before using" below.
9. **Restoring the clipboard**, and UX details such as labels on the agent cursor.

### To change before using

- **Running code vs commands:** ego bundles several steps by "running a Node script". Keeping Node or a JS engine resident in krill conflicts with the memory principle. There are two alternatives (assumption, needs a decision).
  - (a) The daemon takes a **declarative batch command** (list of actions + wait conditions + final snapshot) and handles it at once
  - (b) A short-lived script runner started on request
- **Level of isolation:** spaces in ego share cookies. It is better for krill to allow a choice per space (assumption).
  - Default: an isolated context made with CDP `Target.createBrowserContext`
  - With explicit approval: sharing the user profile
- **CDP passthrough:** even if raw CDP is opened, the daemon keeps a deny list (`Network.clearBrowserCookies`, `Storage.clearCookies` without a scope, `Network.getAllCookies` and so on) and an audit log.

### To avoid

- **Sharing a long-lived Node context:** it takes memory, and `process.env` mixes between agents (`docs/local-runtime-development.md:74-80`).
- **Removing the quarantine attribute on macOS without verification:** `skills/ego-browser/scripts/install.sh:186-188`. krill has also postponed signing, so its install path needs a hash check instead.
- **A design that relies on closed engine features:** snapshots inside the engine, `egoAutomated`. krill has to be designed within what standard CDP can do (`Accessibility.getFullAXTree`, `DOMSnapshot`).
- **Features that avoid detection of automation:** hiding the console and the like raises issues with site terms, so it is doubtful as a product direction (for reference only).
- **The app writing to `~/.agents/skills` on every start:** a pattern that changes the user's environment without permission.
- **Contradictions within the documents:** short-lived and resident descriptions coexist. krill documents have to settle on one process lifetime and write that.

### Open questions for the user

1. Whether to start Chromium for agents on **the daemon side of the server** (headless, with the screen streamed remotely) or on **the desktop side**. gpui has no way to embed Chromium, so attaching an external Chrome/Chromium through CDP is the likely approach (assumption).
2. Whether agent spaces **share the user's real signed-in profile by default** or use **an isolated context by default**.
3. Whether the agent interface is **an imperative CLI/RPC batch** or, as in ego, has **the agent write scripts**. In the latter case, whether to accept the dependency on a JS engine (for example short-lived Node, deno, boa) and its memory cost.
4. The condition for ending an idle Chromium. How many minutes after the number of spaces reaches 0 it ends, and whether it stays if there are user tabs.
5. Whether to quote or port parts of the MIT documents or code of this repository into krill documents and implementation, and if so, where to put the notice.
