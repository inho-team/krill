# UI check U1: `pitter design check`

Checked on 2026-12-26. The design is [pitter-design-check](../superpowers/specs/2026-12-26-pitter-design-check-design.md) and the plan is [U1](../superpowers/plans/2026-12-26-pitter-design-check.md). It has not been checked in the installed build yet.

## What can be used now

| Where | Contents |
| --- | --- |
| Command | `pitter design check <address>` opens the screen at 1440×900 and 390×844, measures it and leaves the problems and pictures in a result folder. `--against` compares with the state before a fix |
| Open pages | `--space` and `--page` measure a signed-in screen or an open window in its current state |
| Skill | `pitter-design` explains the order of checking, fixing and measuring again. It follows on from the feature and bug fix procedures in `pitter-work` |

There are seven rules. `contrast`, `overflow` and `target` are errors, `clip` and `focus` are warnings, `ko-break` is a warning or a note, and `token` is a note. There is no score. Anything that could not be measured does not count as passed and is listed under "not determined".

## Compared with real screens

On the fake API screens of Pitter web, conversation, settings and tickets were opened in two themes and two widths, measuring 12 states. Each took 1–2 seconds. Six kinds of errors came out, and computing the contrast separately from the pixels of the pictures confirmed that all were correct.

| Error (`contrast`, threshold 4.5:1) | Measured | Verdict | After the change to the Slack structure (#237) |
| --- | --- | --- | --- |
| Number badge in the left icon rail | 4.24:1 | Correct | Remains |
| Name icon "서" | 3.61:1 | Correct | Remains |
| Name icon "하" | 3.99:1 | Correct | Remains |
| Name icon "태" | 4.36:1 | Correct | Remains |
| Placeholder of the settings search field (dark theme) | 3.85:1 | Correct | Gone |
| Placeholder of the settings search field (light theme) | 4.43:1 | Correct | Not measured again |

After #237, only the first screen at both widths and settings (dark theme, 1440×900) were measured again. The remaining four were not fixed in this work.

Contrast, overflow, clipping, a small button and a missing focus indicator were planted one at a time on the same screen. In all five cases only the planted problem was new.

## Fixed during the comparison

- Checking an open page also resized other pages of the space, which closed open windows. Only the chosen page is resized now.
- Text behind an overlay covering the screen was counted as "not determined", giving 41 places on the ticket board. It is not the screen in use, so it is left out.
- A button that disappears when focus leaves was wrongly warned about as "no change". There is no appearance to compare with, so it counts as "not determined".

## Skill test

One agent, given only the skill, was handed a small site with planted contrast and overflow problems. It finished with one check, the fixes and one recheck. It used colors from `DESIGN.md`, and it left a color that might have a reason and asked about it. Three places it said were confusing were fixed in the instructions.

## Known limits

- Pages in a space open at 1280×800. An app that draws different screens by width closes open windows when the size changes, so a state that can be opened only at phone width cannot be measured with the command alone. The phone states above were measured by setting the size first with a test runner.
- Text over pictures or gradients, `canvas` and frames from other origins cannot be measured.
- Focus is followed only up to 40 times. Screens with many things to press give "not all focus was checked".
- It works only on the computer with the app. The skill is not sent to other devices.
