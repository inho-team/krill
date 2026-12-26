# krill browser stage 2 (reading and acting) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents read and operate pages of their own space with the `krill browser` command and scripts, and the user can watch that space on the krill screen and end it.

**Architecture:** `PageDriver` in `packages/browser` takes only a CDP channel and does the reading, finding and input. `BrowserService` on the server decides on spaces, runs and limits and holds a `PageDriver` per page. Scripts run in the `krill` command process, and one action is one `/cli/v1/browser` call.

**Tech Stack:** TypeScript, Electron 45.8.2 `webContents.debugger`, hono, zod, vitest, Playwright(Electron)

**Spec:** [krill browser design](../specs/2026-12-19-krill-browser-design.md) sections 4.2, 5, 6, 7.2, 7.3, 8 and 9. Basis: [stage 0](../../analysis/26-browser-probe.md), [stage 1](../../analysis/27-browser-tabs.md)

## Global Constraints

- At most 5 pages per agent space, and at most 4 spaces with loaded pages. Beyond that is refused.
- In the `agent` state, with no command for 30 minutes the pages are unloaded and only the addresses remain. When reopened, the result says so.
- Reading a page covers the visible area by default, up to 12,000 characters. It says so when cut. Values of password fields are masked.
- An element number is bound to (page, frame, document, node), and if that changes it is `stale_ref`. A similar element is not pressed instead.
- `evaluate` only reads, using `throwOnSideEffect`. There is no action that calls CDP directly.
- Only one script at a time runs in a space.
- The record keeps the latest 500 entries with only time, action, site host and result. Typed text, full addresses and page content are not kept.
- Stage 2 has no approvals, so `--login`, `login`, `handoff`, `wait` and `finish --keep` are refused with "not supported yet" (exit code 1).
- Command exit codes: 0 success, 1 failure, 2 usage; 3 is used in stage 3.
- Command routes are attached only to the local server. They do not exist for phones and the external port.
- The user's mouse, keyboard, clipboard and open windows are not touched. Tests use only temporary folders and the test pages in the repository.

## Review Focus

1. The script process dies midway (Ctrl+C, timeout): the run lock must be released at once and remaining actions must not go in. → Task 2 `the run ends when the connection drops`
2. The page navigates or the element disappears during an action: it must end with `stale_ref` or `timeout` instead of hanging. → Task 3 `after navigating, old numbers are stale_ref`
3. Another action while an alert dialog is open: it must be `dialog_open` without waiting. → Task 3 `alert dialog`
4. A page calls a file picker, a print dialog or copy: no window may open on the user's screen and the clipboard must not change. → Task 3 `does not touch what belongs to the user`
5. `await` is missing in a script: it must not succeed silently but wait for the action and report the failure. → Task 4 `reports the failure even without await`

## Shared names

```ts
// packages/browser
export interface Cdp {
  send(method: string, params?: object, sessionId?: string): Promise<any>
  on(listener: (method: string, params: any, sessionId?: string) => void): () => void
}
export class ActionError extends Error { code: ActionErrorCode }
export class PageDriver {
  static attach(cdp: Cdp): Promise<PageDriver>
  run(action: BrowserAction, opts: { signal: AbortSignal; allows(url: string): boolean }): Promise<ActionResult>
  dispose(): void
}
// packages/protocol
export const BrowserAction  // zod discriminatedUnion('do')
export type BrowserReceipt = { value?: unknown; notes?: string[]; popups?: string[]; dialog?: { type: string; message: string } }
// Added to packages/server BrowserHost
cdp(pageId: string): Promise<Cdp>
```

### Task 1: reading and operating pages (`packages/browser`)

**Files:** Create `packages/browser/{package.json,tsconfig.json}`, `src/{index,cdp,errors,target,tree,frames,keys,page}.ts`, `test/{target,tree,keys}.test.ts`. Create `packages/protocol/src/browser-agent.ts`.

**Produces:** the `Cdp`, `ActionError`, `PageDriver` and `BrowserAction` above. The target syntax is `ref=3`/`@3`, `loc=role:button[name=Save]`, `loc=css:…`, `text=…`. Names are compared exactly after collapsing whitespace. If there are several, it reports `ambiguous` with the numbers of the candidates.

- [ ] Failing unit tests: target syntax (names with quotes and brackets, empty values refused), accessibility tree → text (reducing duplicate text, showing values and states, masking passwords, marking the 12,000 character cut, visible area only, controls only, the same result and numbers when read twice), key names (`Enter`, `Shift+Tab`, `Meta+A`, copy and paste keys refused)
- [ ] `pnpm --filter @krill/browser test` confirm failure → implement → pass
- [ ] Commit `browser(driver): reading and operating pages`

### Task 2: spaces, runs, records (`packages/server`)

**Files:** Create `packages/server/src/{browser-agent,browser-cli-routes}.ts`, `test/browser-agent.test.ts`. Modify `browser.ts`, `browser-routes.ts`, `cli-access.ts`, `index.ts`, `test/fake-browser.ts`, `packages/protocol/src/{browser,errors}.ts`.

**Consumes:** `PageDriver` and `BrowserAction` of Task 1.

**Produces:**
- `POST /cli/v1/browser/spaces {name, ticket?, me?}` → `{space}`, `GET …/spaces?ticket=&me=` → `{spaces}`, `POST …/spaces/:id/finish`
- `POST …/spaces/:id/runs` → a response that does not end. The first line is `{"runId":…}`, then an empty line every 15 seconds. When the connection drops, the run ends.
- `POST …/runs/:runId/actions` `BrowserAction & {page?}` → `{result, space}`
- For the screen, `DELETE /api/v1/browser/spaces/:id`, and `spaces: BrowserSpaceView[]` in `browser.changed`

- [ ] Failing tests: filtering the list by name, ticket and session (an empty list if neither is given), a second run refused (`busy`), `the run ends when the connection drops`, blocked addresses, a new window in `popups` of the result as `p2`, pages unloaded after 30 idle minutes and reopened at the next action with an entry in `notes`, not unloaded during a run, shown as "Interrupted" after a restart with actions giving `space_closed`, the record does not exceed 500 and has no typed text or full addresses, the command routes cannot be used with the screen token nor the screen routes with the command token, no routes on the external port
- [ ] Confirm failure → implement → `pnpm --filter @krill/server test` passes
- [ ] Commit `browser(server): run and action API of agent spaces`

### Task 3: connecting to real Chromium (`apps/desktop`)

**Files:** Modify `src/browser-host.ts`, `test/site.ts`. Create `test/browser-agent.test.ts`.

**Consumes:** `BrowserHost.cdp`. An empty `webContents` does not answer CDP, so `about:blank` is opened first. Agent pages have Electron's `-run-dialog` handler removed and are answered through CDP.

- [ ] Failing tests (test pages, built app): saving a form (text, select, check, date), cross-origin iframe and shadow DOM, off-screen button, a covered button is `not_actionable`, `after navigating, old numbers are stale_ref`, `alert dialog`, new window, drag and drop, upload, read-only `evaluate`, screen capture, 1,000 elements within 1 second, `does not touch what belongs to the user` (file picker, print, copy, focus), 4 spaces running at the same time
- [ ] Confirm failure → implement → `pnpm --filter @krill/desktop test` passes
- [ ] Commit `browser(desktop): CDP connection of agent pages`

### Task 4: command and skill (`packages/cli`)

**Files:** Create `src/browser.ts`, `src/browser-script.ts`, `src/skills/krill-browser.md`, `stubs/krill-browser/SKILL.md`, `test/browser.test.ts`. Modify `run.ts`, `client.ts`, `test/skills.test.ts`. Merge `origin/main` (C3) before starting.

**Produces:** `krill browser create|list|run|finish`. In scripts, `space.newPage(url)`, `space.page('p1')`, `space.pages()`, and page actions with the names of design section 6.2.

- [ ] Failing tests: output and exit codes of the four commands, errors with the correct line number of the script, `reports the failure even without await`, a status line at the end even on failure, saving a screen capture to a file, the refused commands, all skill examples run
- [ ] Confirm failure → implement → `pnpm --filter @krill/cli test` passes
- [ ] Add to `apps/desktop/test/browser-agent.test.ts` a test that saves forms in two spaces at the same time with the built app and the real `krill` command
- [ ] Commit `browser(cli): krill browser command and skill`

### Task 5: screen (`apps/web`)

**Files:** Create `src/browser/{SpaceList,SpacePane}.tsx`, `test/browser-space.test.tsx`. Modify `AgentsPanel.tsx`, `App.tsx`, `TabRow.tsx`, `api/{client,store,mock}.ts`, `i18n/{ko,en}.ts`, `apps/desktop/src/browser-host.ts` (so that `capture` reads agent pages too).

- The "Browser spaces" group of the Agents panel shows name and state. Pressing one opens it as a tab. Closing the tab keeps the space. The screen does not change when an agent creates a space.
- The tab shows a page row, the address (read only), `● <name> is driving`, `End space`, and the screen (an image taken anew every 0.5 seconds while viewed, and the position of the last action). It is an image, so clicking it sends no input.

- [ ] Failing tests → implement → `pnpm --filter @krill/web test` passes
- [ ] Commit `browser(web): viewing agent spaces`

## Finishing

- [ ] Check for real that two Claude sessions save test forms in their own spaces at the same time. Codex is checked after 2026-12-22, when its usage limit resets.
- [ ] Leave the results in `docs/analysis/` and fix the changed parts of the design.
- [ ] `pnpm check` passes, one full review, one round of fixes
