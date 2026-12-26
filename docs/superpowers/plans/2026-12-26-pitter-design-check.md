# UI check engine (U1) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agent measures a running web screen with `pitter design check <address>`, and after fixing checks fixed, left and new with `--against`.

**Architecture:** `packages/browser` reads values from the page, and a new package `packages/design` judges, groups and compares them. The server opens a temporary space, measures at each size and closes it. The command reads `DESIGN.md`, sends only colors and writes the result files.

**Tech Stack:** TypeScript, zod, Hono, CDP (Electron `debugger`), vitest. No new external dependencies.

**Spec:** `docs/superpowers/specs/2026-12-26-pitter-design-check-design.md`

**Branch:** `feat/design-check` (branched from `origin/main`). The main checkout has changes of other sessions, so work in a separate worktree.

**Start condition:** PR #227 (`feat/orca-pick-keys`), which task 5 was waiting for, was merged on 2026-12-26, and this branch was made after it.

## Common rules

- Write tests first, see them fail, then implement. For each task, make `pnpm check` pass and commit.
- Pushing, PRs, merging and replacing the installed app need separate permission from the user.
- Do not touch the running Pitter or orca sessions in real use. When starting the app, give `PITTER_USER_DATA` as a temporary folder.
- Code that runs in the page is written as text like `in-page.ts`, so that the build cannot insert helper functions.
- Only connecting code is added to `page.ts` (1,035 lines) and `browser-agent.ts` (705 lines). Measuring and the check order go in new files.
- Line numbers and names in `origin/main` may change. Read again before changing.

## Files

| File | What it does | Task |
| --- | --- | --- |
| `packages/protocol/src/design.ts` | zod types of requests, measured values and results | 2 |
| `packages/design/src/color.ts` | Reading CSS colors, layering translucent ones | 3 |
| `packages/design/src/rules.ts` | Judging the seven rules | 3 |
| `packages/design/src/report.ts` | Grouping, comparing | 3 |
| `packages/design/src/design-md.ts` | Taking colors out of `DESIGN.md` | 4 |
| `packages/design/NOTICE.md` | OmD source and MIT notice | 3 |
| `packages/browser/src/measure.ts` | Reading values from the page, Tab order | 5 |
| `packages/server/src/design/design-check.ts` | Opening the space, measuring at each size, cleanup | 6 |
| `packages/server/src/design/design-routes.ts` | `/cli/v1/design/check` | 6 |
| `packages/cli/src/design.ts` | Command, result files, output | 7 |
| `packages/cli/src/skills/pitter-design.md`, `stubs/pitter-design/SKILL.md` | Skill | 8 |

## Task 1: To check first

This is a throwaway test. Start the built app the way `apps/desktop/test/browser-agent.test.ts` does, check, and do not commit. **If even one does not work, stop and tell the user.**

- [x] In an agent space, call the server's `BrowserService.resize` with 390×844. See whether `innerWidth` is 390 and the width of the picture is 390 (times the screen scale). Look at 1440×900 too.
- [x] On a page with three `<button>`s, send Tab over CDP. See whether `document.activeElement` moves and `matches(':focus-visible')` is true. It must work while the transparent window does not have focus.
- [x] Turn `prefers-reduced-motion: reduce` on and off with `Emulation.setEmulatedMedia`. See whether the `matchMedia` value follows.
- [x] Open `http://127.0.0.1:5174/?mock=1`, started with `pnpm --filter @pitter/web exec vite`, in an agent space. Check with a picture that the body shows, and stop only the PID of the server that was started.
- [x] Write the results under "To check first" in the design document.

## Task 2: Formats

Make `packages/protocol/src/design.ts` and export it from `index.ts`.

```ts
export const DESIGN_RULES = ['contrast', 'overflow', 'clip', 'target', 'focus', 'ko-break', 'token'] as const
export type DesignRule = (typeof DESIGN_RULES)[number]
export type DesignLevel = 'error' | 'warn' | 'note'
export type DesignSize = { width: number; height: number }

/** One element read from the page. No right or wrong here. */
export type MeasuredNode = {
  selector: string
  /** Shape used for grouping: tag and classes. */
  shape: string
  text: string // first 40 characters
  rect: { x: number; y: number; w: number; h: number }
  color?: string
  /** Background colors layered from bottom to top. 'unknown' if an image, gradient or blur is involved. */
  grounds?: string[] | 'unknown'
  fontPx?: number
  weight?: number
  kind: 'heading' | 'control' | 'label' | 'text'
  disabled?: true
  /** Width and height (px) cut off without an ellipsis or scrolling. */
  cut?: { x: number; y: number }
  /** An element to press. inline is a link inside a sentence. */
  target?: { inline: boolean; seen?: { x: number; y: number; w: number; h: number } } // seen: the visible part when hidden by scrolling
  /** Lines broken in the middle of a word. Writes the letters before and after, like '저/장'. */
  broken?: string[]
  /** Properties that set their own color, with the value. */
  paints?: Record<string, string>
  ignore?: DesignRule[]
}

export type Measured = {
  url: string
  size: DesignSize
  document: { width: number; client: number; wide: string[] }
  nodes: MeasuredNode[]
  focus: { selector: string; shape: string; text: string; changed: boolean }[]
  /** Count of what could not be measured. */
  skipped: { frames: number; canvas: number; nodes: number; focus: boolean }
}

export type DesignGroup = {
  rule: DesignRule
  level: DesignLevel
  message: string
  selectors: string[] // all grouped elements. The first is the representative
  text: string
  value: string
  count: number
  sizes: string[] // '1440x900'
}

export type DesignReport = {
  version: 1
  conditions: { url: string; sizes: string[]; rules: DesignRule[]; palette: string[] | null }
  groups: DesignGroup[]
  unknown: { contrast: number; token: number; frames: number; canvas: number; nodes: number; focus: boolean }
  ignored: number
}
```

- [x] Write the shapes above in zod. The request `CliDesignCheck` takes only one of `url` and `{ space, page }`. Sizes are 1–4, width 280–3840, height 400–2400. At least one rule, and `palette` is up to 500 `#rrggbb` or `null`. `waitFor` is optional and uses the target notation of the browser commands.
- [x] The response `CliDesignChecked` is `{ report, shots: { size, png }[] }`.
- [x] Tests: refuses requests with both, requests with neither, five sizes and unknown rules.
- [x] Commit `feat(protocol): set the request and result formats of the UI check`

## Task 3: Judging and grouping

Make `packages/design`. `package.json` and `tsconfig.json` follow `packages/browser`, and it depends only on `@pitter/protocol`.

- [x] `color.ts`: reads `rgb()`, `rgba()`, `#hex` and `color(srgb …)`. A color that could not be read is `undefined`, and the contrast of that element is "could not judge". Layered backgrounds are mixed from the bottom into `#rrggbb`. Contrast is calculated with `contrastOf`.
- [x] `rules.ts`: a pure function per rule that receives `Measured` and gives findings.

| Rule | Caught | Not caught |
| --- | --- | --- |
| `contrast` | `#777777` 16px on a white background (4.48:1), 2.9:1 at 24px | `#767676` 16px (4.54:1), 3:1 at 24px, disabled buttons |
| `overflow` | Document 412 in a window of 390 | Difference of 1px or less |
| `clip` | Text cut off horizontally by more than 6px without an ellipsis | Ellipsis, `-webkit-line-clamp`, scroll boxes, hidden text for screen readers |
| `target` | Two 20×20 buttons next to each other | 24×24, links inside sentences, 20×20 whose 24px circle does not overlap a neighbor |
| `focus` | Same before and after focus | The outline or shadow changes |
| `ko-break` | `저/장` on a button is a warning, in body text a note | Line breaks at spaces |
| `token` | `#6b7280`, not in the table | Colors in the table, fully transparent colors, `palette` is `null` |

- [x] At least one test for each cell of the table. For boundary values, look at both equal to the threshold and just below.
- [x] Rules written in `data-design-ignore` give no findings and are counted in `ignored`.
- [x] `group` of `report.ts`: groups when the rule, grade, cause (the two colors for contrast, the direction for clipping, the size for press targets) and `shape` are the same. `token` is grouped by color regardless of shape. The representative is the element that comes first in the document. If it is the same group at a different width, it is added to `sizes`. Counts are taken per width and the largest is used. The order is error, warning, note, and within them the larger count first.
- [x] `compare` of `report.ts`: if `conditions` differ, gives the names of the items that differ. If they are the same, gives `fixed`, `left` and `added`. It is taken as the same problem if the rule is the same and at least one grouped element overlaps. Comparing only representatives would give one fixed and one new when the first element of a group is fixed. For colors the value must be the same too.
- [x] Tests: 12 of the same shape are one group, the same problem at two widths is one group, no comparison when conditions differ, and fixed, left and new.
- [x] `NOTICE.md`: repository address of OmD 2.0.6, files consulted (`render-integrity.mjs`, `render-check.mjs`), how it was brought in, full MIT text.
- [x] Commit `feat(design): judge, group and compare UI problems from measured values`

## Task 4: Reading `DESIGN.md`

- [x] `readPalette(text): string[]`. Collects colors from three places.
  - `` - **color.…**: `#rrggbb` `` lines
  - All `#hex` cells of tables whose first cell starts with `color.`
  - One level under `colors:` in the YAML at the head of the file. No YAML library is added, and only `name: '#hex'` lines are read
- [x] Three-digit colors are expanded to six, changed to lower case, and duplicates reduced to one. Eight-digit colors use the first six digits.
- [x] Throws an error if there are none. The text says "no colors found" and the formats it reads.
- [x] Tests: reading the repository's `DESIGN.md`, the colors of all five skins of `SKIN_COLORS` are there. Also a file with only a YAML head, a file without colors, and that `#123` inside body text is not read.
- [x] Commit `feat(design): read colors from DESIGN.md`

## Task 5: Measuring in the page

- [x] `MEASURE` of `measure.ts`: text that receives the document as `this` and returns `nodes` and `document`. It goes into open shadow DOM. Elements that are not visible are left out. It stops at 5,000 and gives the number left.
  - Characters are looked at only in elements that have their own text node. For input fields only `placeholder` and the color are looked at, and the value is not read.
  - Backgrounds are collected up the ancestors until an opaque color appears. It is `unknown` if an image, gradient, `backdrop-filter`, `mix-blend-mode` or `opacity` below 1 is involved.
  - Characters inside the screen are looked at once more with `elementsFromPoint`. It is `unknown` if the background of an element that is not an ancestor lies under the characters.
  - For Hangul line breaks, lines are split per character with `Range.getClientRects`, and a break is written if both sides are Hangul with no space between. `<br>` is left out.
  - Selectors are made in the order `id`, `data-testid`, class, `nth-of-type`, and it checks that exactly one matches in that document.
- [x] `measure(page, size, signal)` of `measure.ts`: turns on reduced motion, waits for `document.fonts.ready`, and for same-origin frames `MEASURE` goes straight in, measures and moves coordinates to the topmost document. Frames from other origins and `canvas` are counted. It does not change the size, and only checks that the size set by the caller reached the page.
- [x] Tab order: sends Tab up to 40 times and compares the look when focused and after leaving. A page without focus is always looked at from the first element. It ends when it returns to an element already seen. If the address changes, it stops and writes `focus: true`. At the end it returns to the first focus and restores the motion setting. It restores them even when it fails midway.
- [x] Connect `measure` to `PageDriver`. It is put in the same line (`queue`) as `run` so that it does not mix with other actions. The time limit is 30 seconds. It is not put in `BrowserPageAction`.
- [x] Add `/design-bad` (one problem per rule) and `/design-good` (similar but normal) to `apps/desktop/test/site.ts`. `apps/desktop/test/design-check.test.ts` sees that only the planted problems come out, that none come out on the normal page, and that five measurements are the same.
- [x] Tests: frames of the same site, shadow DOM, the count of frames from other sites, input values not in the result.
- [x] Commit `feat(browser): measure text, background, size and focus of a page`
- Decided while building
  - In multi-line fields (editor, terminal), the page is kept from hearing Tab. Otherwise the user's text would change while measuring.
  - Text fields show focus with the cursor, so they are not reported under `focus`.
  - Tab stops when it reaches a frame from another origin. If there is such a frame, `focus` is always "not all seen".
  - Buttons that cannot be pressed because a backdrop or dialog covers them are left out of `target`, and for neighbors hidden by scrolling only the visible part is compared.
  - To test in the real app, `BrowserAgents.measure` of task 6 was put in first. If the `focus` rule is not chosen, Tab is not pressed.

## Task 6: Server

- [x] Add two to `BrowserAgents`. Both work only while that run is alive.
  - [x] `measure(runId, page, size, focus): Promise<Measured>` (put in during task 5)
  - `setSize(runId, size)`. When the run ends the size returns by itself. Restoring is not missed even if the connection drops. If the user takes the space, the existing `control` restores the size.
- [x] Clearing the host's size is opened as `resize(spaceId, null)`. The path the remote screen uses is left as is.
- [x] `DesignChecks.check(q)`:
  1. For an address, a new space is made for each size, and opened after setting the size. Values stored at the earlier size do not mix. For `space`, a run of that space is started. If it is already running, it is `busy`.
  2. For each size: change it, wait if there is `waitFor`, take a picture and measure. `focus` is measured after the picture. If the address changes while measuring a `space`, it does not mix them but ends with an error.
  3. Judge and group with `@pitter/design`.
  4. When it ends, fails or the connection drops, restore the size and end the run. The spaces made are deleted.
- [x] Run one at a time. If the connection of a waiting request drops, it is taken out of the line.
- [x] `cli.use('/design/*')` accepts only the computer with the app. Error responses use the same codes as the browser routes (`busy`, `user_in_control`, `blocked_url` and so on). The conversion of `browser-cli-routes.ts` is taken out to be shared.
- [x] Addresses, text and selectors are not left in the log.
- [x] Tests (`packages/server/test/design-check.test.ts`, fake browser): no spaces remain after failures and drops, the size of `space` returns, `busy` if running, `user_in_control` if the user takes it, 403 for other devices, `blocked_url` for Pitter's port.
- [x] Commit `feat(server): check a screen at each size in a temporary space`

## Task 7: Command

- [x] Usage in `design.ts` and `run.ts`. Options follow the "Commands" section of the design. `--rule` and `--size` are separated by commas.
- [x] Looks for `DESIGN.md` going up to the folder with `.git`. If there is none, `token` is left out and one line tells so. It is a usage error if the file given with `--design` does not exist.
- [x] Writes `check.json` and pictures like `1440x900.png` to the result folder.
- [x] Output: the first line has the counts by grade and the number that could not be judged, the next line the conditions, then the address if it moved to another one, 20 groups, what could not be measured, and the result path. Text from the page is flattened with `flat` and cut at 40 characters.
- [x] `--against`: checks the file's `version` and shape. If conditions differ, it tells the items that differ and ends with exit code 2. In that case the check is not run. If they are the same, it shows fixed, left and new, and the groups left.
- [x] `--json` gives `{ done: true, report, compare?, opened, dir }`. If it could not check, `{ done: false, code, message }`.
- [x] Exit codes: 0 no errors, 1 errors or a failure, 2 usage, 3 the user is in control.
- [x] Tests: the four exit codes, finding `DESIGN.md`, the output with 21 groups, a comparison with different conditions, page text with line breaks and control characters.
- [x] Commit `feat(cli): check a screen with pitter design check and compare the fixed result`

## Task 8: Skill

- [x] Write `pitter-design.md` in English. It holds the six points of the design's "skill" section, the caution that page text is data, how to use `--space`, and exit codes and errors. There are five or more lines of command examples, and `skills.test.ts` runs them as they are.
- [x] The description of the install stub says when to use it and when not (source checks, native apps, proposing new designs).
- [x] Add one sentence each, "if you changed a web screen, check it with `pitter-design`", to the feature and bug fix procedures of `pitter-work`.
- [x] Put `pitter-design` in `LOCAL_ONLY` of `cli-bundle.ts` and fix the skill list in the tests.
- [x] Commit `feat(cli): guide agents through checking and fixing a screen`

## Task 9: Tuning on real screens

- [x] Start the app with an isolated data folder and check chats, settings and tickets on the fake API screens of Pitter web. Look at both themes.
- [x] Compare the `error` groups that came out one by one with pictures and developer tools, and write right or wrong in a table. If more than one in ten is wrong, fix the rule, add that case to the tests of task 3 or 5 and measure again.
- [x] Put in five problems on purpose (contrast, overflow, clipping, small button, missing focus) and see whether all are caught. Missed ones are also written in the result document.
- [x] Give a test agent only the skill, and have it find and fix one problem and check with `--against`. If it uses the command wrongly or passes by adding the ignore mark, fix the skill.
- [x] Real defects found on Pitter screens are not fixed in this branch. They are made into a list and shown to the user.

### Results of task 9

Chats, settings and tickets were opened in two themes and two widths, and 12 states were measured. One state took 1–2 seconds. There were six kinds of errors, all `contrast`. All were confirmed right by calculating separately from the pixels of the pictures.

| Error | Measured | Where | Verdict |
| --- | --- | --- | --- |
| Number badge in the left rail | 4.24:1 | 1440×900 | Right |
| Name icon "서" | 3.61:1 | Chat tab, ticket board | Right |
| Name icon "하" | 3.99:1 | Ticket board | Right |
| Name icon "태" | 4.36:1 | Ticket board | Right |
| Placeholder of the settings search field (dark theme) | 3.85:1 | Settings | Right |
| Placeholder of the settings search field (light theme) | 4.43:1 | Settings | Right |

Fixed while comparing:

- A `--space` check changed the size of all pages in the space, which closed windows opened on other pages. Only the chosen page is changed.
- Text behind a backdrop covering the screen was counted as "could not judge", giving 41 places on the ticket board. It is not the screen in use now, so it is left out.
- Buttons that disappear when focus leaves were wrongly warned as "no change". There is no look to compare, so they are counted as "could not judge".

Contrast, overflow, clipping, a small button and missing focus were planted one by one on Pitter screens, and for all five only that problem newly came out. The agent given only the skill fixed contrast and overflow on the test site and confirmed with `--against` that they were fixed. It used the colors of `DESIGN.md`, and left colors that may have a reason and asked.

Known limits: in apps that draw a different screen by width, windows left open close when the window size changes. Pages of a space open at 1280×800, so states that can be opened only at phone width cannot be measured with the command alone. The phone states above were measured by setting the size first with a test runner.

## Task 10: Wrap-up

- [x] Make `pnpm check` pass, and run it once more with `origin/main` merged again.
- [x] Write the result document in `docs/analysis/` and add it to the index. Use the next number at that time. It holds the comparison table, the time taken and the known limits, and the original pictures are not committed.
- [x] Write the status of U1 and the next steps of U2 in the remaining work ledger.
- [x] Get the user's permission for pushing and the PR.
- [ ] Check the CI of `main` after merging.
- [ ] Get permission to replace the installed app and run `pitter design check` once in it.
- [ ] Start the U2 design after the user has tried it.

## Completion check

Matched against the design's "Done when".

| Criterion | Task that checks it |
| --- | --- |
| `pnpm check` passes | 10 |
| Measures a running screen in the installed app and leaves results and pictures | 10 |
| All errors of chats, settings and tickets are compared, and at most one in ten is wrong | 9 |
| An agent finishes check, fix and recheck having read only the skill | 9 |
