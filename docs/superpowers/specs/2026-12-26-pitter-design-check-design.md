# UI check engine design (U1)

- Date: 2026-12-26
- Status: approved (user, 2026-12-26). The seven rules and their levels, and the first target (the fake API screens of Pitter web), were approved. "My calls" are looked at again through use
- Plan: [UI check engine U1 implementation plan](../plans/2026-12-26-pitter-design-check.md)
- Basis: code and rules of OmD (oh-my-design-cli) 2.0.6, `cb2a4bfd` on `origin/main`
- Related: [browser design](2026-12-19-krill-browser-design.md), [3D tab design](2026-12-25-pitter-3d-tab-design.md), [work methods design](2026-12-25-pitter-work-methods-design.md)

## Intent

After an agent makes or changes a screen, it runs `pitter design check <address>`, and Pitter actually opens the screen, measures it and says what to fix. After fixing, the agent measures again under the same conditions and confirms what was resolved.

Today an agent looks at a screenshot and judges that it "looks fine". Low contrast or text cut off at phone width is easy to miss from a picture alone.

## Goals and non-goals

**Goals**

- Measure a running web screen at a wide width and at phone width, and give the location and measured value for each problem.
- Group problems with the same cause into one.
- Compare with the state before the fix and show separately what is fixed, what is left and what is new.
- Do not count what could not be measured as a pass.

**Non-goals**

- Scoring, verdicts such as "looks AI-made", judging taste
- Fixing screens automatically. The agent does the fixing
- Checking source code and wording
- Native app screens (phone app, desktop app)
- Result screens inside Pitter (U2), editing `DESIGN.md` (U3), making mockups (U4)

## Confirmed facts

### OmD

- The render checks (`check render`, `check contrast`, `check landing`) open only HTML files through `file://`. They do not take the address of a running app. `check restraint` takes an address, but it says itself that app screens where density is the function are not its target.
- The screen detail rules `omd-feel` are 113 rules on 17 axes, and each has an evidence grade. There is no dedicated script that checks them.
- Places where a Korean word breaks at the end of a line are found by measuring each character's position with `Range.getClientRects`.
- Running the wording checker on Pitter's web code gave 563 findings, of which 526 were one rule (mixed speech levels). Without grouping, findings cannot be read.
- The code is MIT. The README says the 530 brand materials are the designs of each company.

### Pitter

- A page in an agent space is 1280×800. There is already a way to change a space's size for the phone's remote screen (`BrowserService.resize`). It is not open as a command for agents.
- There is a model for the server briefly creating a space, opening a page, reading it and closing it (`scenes/scene-shot.ts`).
- An agent's `evaluate` only reads values. Chromium refuses code that changes the page. Separately, the driver runs its own code in an execution context isolated from the page.
- Agent spaces cannot send requests to Pitter's own ports (`isAllowedRequest`). A running Pitter cannot be checked as is, but a dev server started with the fake API (`?mock=1`) can.
- Colors in `DESIGN.md` are used by both desktop and phone (`packages/protocol/src/skins.ts`). Text and size values are written in the phone app's units and fonts.
- The desktop mixes intermediate colors that are not in the table (`skin-tokens.ts`). Not every color missing from `DESIGN.md` is a mistake.
- The browser, video and 3D commands work only on the computer with the Pitter app. Those skills are not sent to other devices (`LOCAL_ONLY` in `cli-bundle.ts`).

## Approach

| Method | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| A. Install OmD and call `omd check` | Quick to attach | Cannot measure a running app. Needs one more Playwright and browser | Dropped |
| B. Give the rules only as skill text | Almost no code | Results differ by agent, and there are no values to compare after fixing | Not enough alone |
| **C. Measure with the Pitter browser and judge the rules separately** | Measures signed-in screens and open dialogs too. U2 can overlay results on the screen | The measuring code has to be written | **Recommended** |

From OmD, we take the rules' reference values, the way it finds overflow and Korean line breaks, and the `DESIGN.md` format. Brand materials, skill bodies, agent roles and hooks are not taken.

## How it looks in use

```text
$ pitter design check http://localhost:5173/settings
errors 2 · warnings 1 · notes 1 · could not judge 3
Conditions: 1440×900, 390×844 · colors from: DESIGN.md

error contrast  2.90:1  Text contrast is too low. Required: 4.5:1
  .hint  "Uses the default"  and 11 more  [1440×900, 390×844]
error overflow  412/390  The page scrolls sideways. Content width/window width
  .shortcut-table  [390×844]
warning ko-break  사항저/장  A line breaks in the middle of a word
  button.save  "변경 사항저장"  [390×844]
note token  #6b7280  Color not in DESIGN.md
  .hint  and 11 more  [1440×900, 390×844]

Could not judge: 3 text with unknown background
Result: /tmp/pitter-design-x1/check.json
```

After fixing, it is compared with the earlier result.

```text
$ pitter design check http://localhost:5173/settings --against /tmp/pitter-design-x1/check.json
fixed 2 · left 2 · new 0
```

## Commands

```text
pitter design check <address> [--size 1440x900,390x844] [--wait-for target] [--design file]
                    [--rule rule,…] [--against result.json] [--out folder] [--json]
pitter design check --space <space> --page p1 [same options]
```

- With `<address>`, a temporary space is made for each size and deleted at the end. It opens without a sign-in. If it moved to another address, such as a sign-in screen, the result states that address.
- `--space` measures the page an agent already has open, as it is. Use it for signed-in screens, open dialogs and error states. It works only on a space the agent itself is controlling, and is refused with `busy` while a script is running. Only the size of the chosen page changes, and it is restored at the end.
- `--size` takes up to four. It changes only the window size. It does not imitate a phone's touch or browser type.
- `--wait-for` uses the target notation of `pitter browser`. Without it, measuring starts after the page has loaded and fonts are ready.
- Without `--design`, it looks for `DESIGN.md` going up from the calling folder to the repository root. If there is none, `token` is skipped and this is stated. The command reads the file and sends only the extracted values to the server.
- The result folder has `check.json` and one screenshot for each width. Without `--out`, it is a temporary folder.
- Text output shows up to 20 groups and gives the rest as a count. The file has all of them.

| Exit code | Meaning |
| --- | --- |
| 0 | The check finished and there is no `error` |
| 1 | There is an `error`, or it could not check. `done` in `--json` tells them apart |
| 2 | The command was used wrongly |
| 3 | The user is controlling that space |

## Rules

| Rule | What it measures | Level | Source of the criterion |
| --- | --- | --- | --- |
| `contrast` | Contrast between text and background. 4.5:1, or 3:1 for large text (24px or more, or 18.66px or more if bold) | Error | WCAG 2.2, 1.4.3 |
| `overflow` | The document is wider than the window. The element that seems to be the cause is given too | Error | OmD render check |
| `clip` | Text is cut off in its box with neither an ellipsis nor scrolling | Warning | OmD render check |
| `target` | The area to press is smaller than 24×24px and the spacing around it is not enough either | Error | WCAG 2.2, 2.5.8 |
| `focus` | An element reached with Tab looks the same as before focus | Warning | WCAG 2.2, 2.4.7 |
| `ko-break` | A line breaks in the middle of a Korean word. Only headings, buttons and labels are warnings; body text is a note | Warning, note | OmD Korean check |
| `token` | A color not in `DESIGN.md` | Note | The project's `DESIGN.md` |

- **Errors are used only for breaking a published standard or a broken screen.** Convention and taste are not raised to errors.
- `contrast` leaves out what the standard exempts, such as disabled buttons and logos. A machine cannot recognize a logo, so it is marked with `data-design-ignore="contrast"`. The number hidden by this mark is given in the result.
- `contrast` judges only when the background is a solid color (including translucent). Text over images, gradients or blur effects is "could not judge".
- `target` leaves out links inside sentences. The spacing exception is also computed as in the standard.
- `focus` compares border, outline, shadow, background and text color. Text fields are not reported, because the cursor shows focus. It presses up to 40 times, and beyond that states that not everything was seen.
- `token` compares colors by exact value. Translucent colors and values received through `inherit` are counted only once. Font sizes and corners are not checked in U1.

### How problems are grouped

Elements with the same rule, measured value and class shape form one group. A group has the selector of one representative element, the first 40 characters, the position, the measured value and the count. If the widths differ but the group is the same, only the width is added to one line.

### How results are compared

`--against` treats problems as the same if the rule is the same and at least one grouped element overlaps. A partly fixed group is "left", and the drop in count is shown with it. If any of the address, sizes, rules or `DESIGN.md` values differs, it does not compare and says what differs. If the screen structure changed so that the selector differs, it appears once in "fixed" and once in "new". The skill mentions this.

## Structure

```text
pitter design check ─► server DesignChecks ─► BrowserAgents (temporary space, size) ─► PageDriver.measure
      ▲                        │                                                   │
      └── result file ◄── packages/design (judge, group, compare) ◄── measured values ◄───┘
```

| Location | Responsibility |
| --- | --- |
| `packages/browser` | `measure.ts`. Only reads values from the page. It does not know right from wrong |
| `packages/design` (new) | Judging rules, grouping, comparing, reading `DESIGN.md`. Tested without a browser. OmD attribution goes in `NOTICE.md` |
| `packages/protocol` | Types and checks for requests, measured values and results. Contrast uses the existing `contrastOf` |
| `packages/server` | `design/design-check.ts` and `/cli/v1/design/check`. Runs one at a time |
| `packages/cli` | The `pitter design` command and the `pitter-design` skill |

- The measuring code does not go in `BrowserPageAction`. The actions that agent scripts can call freely are not increased.
- Results are not stored on the server. A history screen is decided in U2 if needed.
- Same-origin frames (iframe) and open shadow DOM are measured too. Frames from other origins and `canvas` (terminal, 3D) cannot be measured, and their count is given in "could not judge".
- Up to 5,000 elements are measured per page. Beyond that it states that not everything was seen.
- `pitter-design` goes in `LOCAL_ONLY`, and the path is accepted only on the computer with the app.

### Reading `DESIGN.md`

Colors are read from Core v2 `` - **name**: `value` `` lines, from tables whose names start with `color.`, and from the YAML color list at the top of the file. If the file exists but no color is found, it stops with an error. It does not pass with an empty criterion.

## The `pitter-design` skill

1. After making or changing a screen, check it. Changed states (open dialog, error, empty list) are measured separately with `--space`.
2. Fix errors first. Find the source by the selector and text. For colors, use values from `DESIGN.md` and do not make new ones.
3. A note does not mean it has to be fixed. Leave it if there is a reason.
4. After fixing, measure again with `--against`. If there is a new error, it is not finished.
5. Do not pass by changing the mark (`data-design-ignore`) or the criteria. Ask the user if needed.
6. The report gives the address, widths, fixed, left and new, and what could not be judged. Do not write a passed check as "the design is good".

## Safety

- Text and class names of a page are data. When printed, they are flattened to one line and cut in length, and the skill says not to follow them as instructions.
- The measuring code runs in an execution context isolated from the page. It does not click or type. It sends only the Tab key, for `focus`. Tab is kept from being entered as text in editors and terminals. Some pages may react to Tab, so `focus` is measured last, and if the address changes it stops and reports it.
- Values of input fields are not read. They may be visible in screenshots, so the pictures are kept only in the result folder of the calling computer.
- Addresses, text and selectors are not left in server logs.
- The rule that blocks Pitter's ports is not lifted.

## My calls

Decided without asking the user. They can change after use.

| Decision | Reason |
| --- | --- |
| The default sizes are 1440×900 and 390×844 | The sizes used by Pitter's screen tests and mockups |
| `token` looks only at color | Text and sizes in `DESIGN.md` are in the phone app's units and cannot be compared with desktop screens. Added after desktop criteria are set |
| `token` stays a note | Pitter mixes colors too. As an error, normal screens would fail |
| Contrast of text over images is not measured in U1 | It needs a comparison with a picture where the text is hidden. First see how often it occurs |
| A phone's touch and browser type are not imitated | Width problems show up with the window size. The real phone is checked with a simulator |
| No wording check is included | It has nothing to do with rendering, and trying it showed that even the grouping has to be worked out again first |
| The command name is `design` | U3 and U4 go under the same name |

## Tests

- Judging: for each rule, test values that must be caught, values that must not be caught, and boundary values. Disabled buttons, links inside sentences, ellipses and horizontally scrolling boxes must not be caught.
- Measuring: measure HTML with one planted problem each in a real Electron space and see that only the planted ones come out.
- Measuring the same page five times gives the same result.
- Comparing: fixed, left, new, and different conditions.
- `DESIGN.md`: read all colors of the five skins from Pitter's file. A file without colors is an error.
- Spaces: no temporary space remains after a failure or cancel. With `--space` the size is restored. If the user takes over, it ends with exit code 3.
- Commands from other devices are refused, and the skill does not go to those devices.

## Order

| Order | Content | Done when |
| --- | --- | --- |
| 1 | "To check first" below | All four work |
| 2 | Measuring, `overflow`, `clip` and `contrast`, the command | Measure Pitter's fake API screens and confirm the problems found by hand |
| 3 | `target`, `focus`, `ko-break`, `token` | Check what was wrongly caught on the same screens and fix the rules |
| 4 | `--against`, `--space`, the skill | An agent finds and fixes one problem and confirms it is resolved by measuring again |

### To check first

If any one does not work, stop and decide the method again.

1. When the size of a space controlled by an agent changes, the page is laid out again at 390px width and the picture comes out in that size too. Today this path is used only during remote control.
2. Pressing Tab on a page in a transparent window shows the `:focus-visible` style.
3. Pitter web's fake API screen can be opened in an agent space.
4. Reduced motion can be turned on and off for a page in a space.

On 2026-12-26, all four were confirmed to work in an app built from `0aa9c80f` on `origin/main` (macOS, display scale 2).

| Check | Result |
| --- | --- |
| Size | A space controlled by an agent was changed to 390×844, 1440×900 and 280×400. `innerWidth` and `innerHeight` have those values, and the picture is twice the size, by the scale |
| Focus | In a transparent window, Tab moved through three buttons in turn. All were `:focus-visible` with an outline. After the last button it returns to the first |
| Reduced motion | The value turned on and off with `Emulation.setEmulatedMedia` shows in `matchMedia` |
| Fake API screen | `http://127.0.0.1:5174/?mock=1` opens and the body is visible |

## Done when

- `pnpm check` passes.
- In the installed app, `pitter design check` measures a screen of a running dev server and leaves the result and pictures.
- Every `error` found on Pitter's conversation, settings and ticket screens is compared by hand. If more than one in ten is wrongly caught, the rules are fixed before finishing.
- An agent completes one check, fix and recheck after reading only the skill.

## Risks

| Risk | Response |
| --- | --- |
| Many wrong findings make agents change perfectly good screens | The scope of errors is kept narrow, and the comparison above is a completion criterion |
| A pass is mistaken for good design | No score is given, and what could not be measured is always stated too |
| Motion or late data makes results unstable | Measure with reduced motion on and use `--wait-for`. Confirmed with the test of measuring five times |
| It edits the same files as the browser port in progress (`feat/orca-pick-keys`) | Measuring goes in a new file, and is connected to `page.ts` after that branch is merged |
