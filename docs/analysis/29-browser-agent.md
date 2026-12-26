# krill browser stage 2 (reading and control) results

- Date: 2026-12-19
- Design: [krill browser design](../superpowers/specs/2026-12-19-krill-browser-design.md), plan: [stage 2 plan](../superpowers/plans/2026-12-19-krill-browser-2-agent.md)
- Environment: macOS (Apple Silicon), Electron 45.8.2, temporary data folder

## Completion criteria

| Criterion | Result | How it was checked |
| --- | --- | --- |
| Claude saves a form in a space | Yes | Two Claude Code sessions (Sonnet 5.5) ran at the same time. Each read the skill, created a space, filled in name, introduction, date, plan and consent, saved, and finished the space. About 20 seconds, and the results did not mix |
| Codex saves a form in a space | Not yet confirmed | To be checked after the usage limit resets on 2026-12-22 |

Both sessions wrote their commands from the usage body alone (`krill skills get krill-browser`). One got an option name wrong and then chose again using the names in the error.

## What works

- `krill browser create | list | run | finish`. The script runs in the command's process, and each page action is one server call. If the command dies, the run ends and the space is released.
- Reading a page as text (visible area, everything, a part, or controls only), screenshots, and reading values (`evaluate`; code that changes the page is rejected).
- Click, fill, select, keys, drag and drop, file upload, wait. They also work in cross-origin iframes, shadow DOM and on off-screen elements.
- A new window becomes `p2` in the same space, and an alert window blocks other actions until it is answered.
- It does not touch the user's clipboard, focus, file picker or print window. Operating system menus show even from a transparent window, so dropdowns, color and date pickers and suggestion lists are kept from appearing; this was confirmed with the macOS window list. Sound is off too.
- After 30 minutes without use the page is unloaded and reopened on the next action. When krill quits, the space stays as "Interrupted".
- Choose a space under "Browser spaces" in the Agents panel to view it as a tab. Closing the tab keeps the space.

## Changes from the design

- `--keep` and `wait` were also moved to stage 3. There is no screen to take over a space yet. To keep one, simply do not call `finish`.
- The space view is a picture taken every 0.5 seconds. There is no path for input. Stage 4 changes it to screen streaming.
- No ego-lite code was ported; it was written anew with standard CDP.

## Current limits

- There is no approval or control handover. krill does not stop what an agent does on a site; the skill only says to ask before buying, posting, sending or deleting. The space does not have the user's sign-ins.
- `evaluate` can read the value of a password field. Reading the page masks it.
- For boxes that scroll internally, hidden content also appears in the "visible area".
- Sites that need sign-in, using downloaded files and the clipboard are not available.
- Spaces cannot be viewed on a phone (stage 4).
- `waitForText` also matches a value just typed and the page title. To confirm a save, use text that appears only after saving.
- On a page that blocks leaving, `goto` does not wait for the navigation and reports that an alert window appeared. The navigation does work.
- It does not report a new window blocked by the page limit (5 per space).
- Giving `evaluate` an async function returns `{}` instead of an error.
- If the first action after reopening an unloaded page fails, the notice that it was reopened is missing.
- On long-used pages, element numbers are not cleaned up and slowly accumulate.
