# Computer control (`krill computer`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agent in a krill chat reads and operates only the app windows the user allowed, through `krill computer`.

**Architecture:** One more orca connection, just for operation, is stored per device. The server's `ComputerControl` holds permissions per chat, device and app in memory and calls `orcaComputer` only after checking the permission. Permission cards and stopping are answered only through the screen API, and state is sent as `computer.changed`.

**Tech Stack:** TypeScript, zod 4, Hono, React 19, vitest, orca RPC `computer.*`

**Spec:** `docs/superpowers/specs/2026-12-20-krill-cli-computer-design.md`

## Global Constraints

- A permission is per chat+device+app and is kept only in memory. It ends after 30 minutes without use. Unanswered cards also disappear after 30 minutes.
- A `--front` permission is for one action, up to 5 minutes after the answer. If no command hears the answer within 5 seconds, the chat is notified.
- `use` and `--front` wait up to 100 seconds, exit code 3. One request is at most `CLI_WAIT_SLICE_MS` (50 seconds).
- Screen content, window titles, typed text and captures are not put in logs or `received` of errors.
- Text to type is taken only from standard input. Captures are JPEG, 0600, deleted after an hour.
- Settings change only in the window on the local Mac, and answers come only from the screen (the window on the local Mac and registered phones).
- Comments, documents and command output in Korean, skill bodies and descriptions in English.

## Review Focus

- A command waiting on a card is cut with Ctrl-C and then the user allows it → the action does not go out.
- The element number belongs to another window → the element written on the card does not differ from the element actually pressed.
- Stop arrives in the middle of a read → what was read does not reach the agent.
- There are several processes with the same ID, or the pid becomes another app after permission → content of another app does not go out.
- The final line break of `echo text | krill computer type` → is not entered as Enter.

---

### Task 1: Protocol and orca calls

**Files:** Create `packages/protocol/src/computer.ts`, `packages/orca-client/src/computer.ts`, tests `packages/protocol/test/computer.test.ts`, `packages/orca-client/test/computer.test.ts`, `packages/orca-client/conformance/computer.conformance.test.ts`; Modify the two `index.ts`, `messages.ts`

**Interfaces — Produces:**
- `ComputerAction` (kind: `click|action|set|type|paste|key|scroll|drag`), `CliComputerUse/Open/Look/Act/Wait` requests, `CliComputerView` (tree, window, shot?), `CliComputerActed`, `ComputerAsk`, `ComputerUse`, `ComputerServerMessage` (`computer.changed`), `HostComputer`
- `orcaComputer: { info, apps, windows, read, act, launch }`, `notSent(e): boolean` (an error where it is certain that nothing was sent), `treeLines(text)`, `showTree(text, {find,max})`, `treeMatches(...)`

- [ ] Failing tests: the method and parameters called for each action (`key: 'Return'`→`pressKey`, `CmdOrCtrl+A`→`hotkey`, front→`restoreWindow`), no screen text in unknown response errors, finding together with ancestors, truncating, `notSent`
- [ ] Implement and confirm it passes, commit

### Task 2: Connection just for operation

**Files:** Create `packages/server/src/computer-links.ts`, `computer-apps.ts` (blocked apps), two tests; Modify `local-pairing.ts`, `orca-deps.ts`

**Interfaces — Produces:** `ComputerLinks` (`enable(hostId, code?)`, `disable(hostId): {revoke?}`, `status(hostId): HostComputer`, `get(hostId): {conn, platform}`, event `off`), `blockedApp(app, platform): string | undefined`, `isBrowser(id)`

- [ ] Failing tests: refuses the code of another device, refuses a code without permission, revokes the new pairing of this computer when storing fails, `off` and revoking when turned off, cleanup when a device is deleted, no code in errors or logs, the table of blocked apps
- [ ] Implement, pass, commit

### Task 3: Permission and operation

**Files:** Create `packages/server/src/computer-control.ts`, `packages/server/test/computer-control.test.ts`

**Interfaces — Produces:** `ComputerControl` (`apps, use, open, windows, read, wait, act, snapshot, answer, stop, permit, close`; event `computer`)

- [ ] Failing tests: every item of "Automatic tests" in the design and the first four lines of Review Focus
- [ ] Implement, pass, commit

### Task 4: Routes, alerts, assembly

**Files:** Create `packages/server/src/computer-routes.ts`; Modify `cli-access.ts`, `cli-caller.ts`, `external.ts`, `ws.ts`, `index.ts`, `alerts.ts`, `push.ts`, `protocol/src/push.ts`, tests `computer-routes.test.ts`, `alerts.test.ts`, `cli-permissions.test.ts`

- [ ] Failing tests: answering with a command token 401, answering and stopping from the phone work, settings from the phone 404, a blocked device operating another device 403, one alert per card
- [ ] Implement, pass, commit

### Task 5: Command and skill

**Files:** Create `packages/cli/src/computer.ts`, `packages/cli/src/skills/krill-computer.md`, `packages/cli/stubs/krill-computer/SKILL.md`, test `computer.test.ts`; Modify `run.ts`, `skills.test.ts`, the guidance in the bodies of `krill-browser` and `krill-terminals`

- [ ] Failing tests: values sent per command, exit codes 0/1/2/3, waiting on in slices up to 100 seconds, capture permissions and cleanup, the three result texts, removing one final line break, every skill example runs
- [ ] Implement, pass, commit

### Task 6: Screen

**Files:** Create `apps/web/src/computer/ChatComputer.tsx`, `apps/web/src/settings/HostComputer.tsx`, two tests; Modify `store.ts`, `client.ts`, `mock.ts`, `AgentPane.tsx`, `SettingsDialog.tsx`, `open-space.ts`, `sw-source.ts`, `ko.ts`, `en.ts`

For a chat with a waiting card, the store shows the status as `attention`. The Needs you count, the lists and the phone screen follow along.

- [ ] Failing tests: the card only in that chat; allow, deny, stop, and changing a denial to allow; browser warning; turning settings on, entering a code, turning off, the revoke command; pressing an alert opens that chat
- [ ] Implement, pass, commit

### Task 7: Check and finishing

- [ ] `pnpm -r typecheck`, `pnpm exec oxlint`, `pnpm exec prettier --check .`, `pnpm -r test`
- [ ] One new reviewer; findings are fixed starting from a failing test
- [ ] Real check on three devices: reading, typing, stopping, denying and `--front` with test TextEdit and Notepad windows, allowing from the phone
- [ ] Result document `docs/analysis/40-c10-cli-computer.md`, remove the test connections
