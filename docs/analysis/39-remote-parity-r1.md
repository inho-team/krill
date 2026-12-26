# Remote parity R1 (tablet layout and features missing on the phone) results

- Date: 2026-12-20
- Design: [remote parity design](../superpowers/specs/2026-12-20-krill-remote-parity-design.md), plan: [R1 plan](../superpowers/plans/2026-12-20-krill-remote-parity-r1.md)
- Checked on: the local Mac, Safari in the iOS 27.2 simulator (iPad Air 11, iPhone 16), Chromium. In the real orca only test worktrees were made, and then deleted. The test devices were also newly made and deleted.

## What was built

- **Tablet layout:** at widths 641–899 both side panels are drawers, at 900–1159 only the right one is, and from 1160 it is the same as the desktop. Opening a terminal or file from a drawer closes it.
- **Touch:** holding a tab opens its menu, and split dividers can be dragged with a finger.
- **On-screen keyboard:** the whole screen shrinks by the height the keyboard covers, so the last terminal line and the shortcut key row stay above it. Tablet terminals have the shortcut key row too.
- **Phone:** added file browsing in Spaces, `All Git actions` on the Changes screen (everything in the desktop Git panel: branches, stash, merge, rebase, commits and so on), and splits in the terminal `⋯` menu. Split panes are viewed one at a time, chosen in the row below the tabs.

## Confirmed on the simulator

| Item | iPad | iPhone |
| --- | --- | --- |
| Opening a drawer, closing it by opening a terminal | Yes | Not applicable |
| Rotating between portrait and landscape with a drawer open | Yes. No dark overlay remains | Not looked at |
| Holding a tab | Yes | Not applicable |
| Splits | Splitting and dragging the divider work | Splits from the menu and the pane row appears |
| Terminal and shortcut key row above the on-screen keyboard | Yes | Yes |
| Korean (several words, mixed with English, after Enter and `↑`, deleting) | Yes | Yes |
| `ctrl` in the shortcut row, then `c` | Up to `ctrl` being held | Yes |
| File browsing, full Git screen | Not looked at | Shown. Actions such as commit were not pressed |

## Found and fixed in testing

| Problem | Fix |
| --- | --- |
| In iPhone and iPad terminals, Korean broke into separate letters (`ㅎㅏㄴㄱㅡㄹ`), with both the on-screen and hardware keyboards | iOS rewrites the previous character in the field without composition events, but xterm blocked the keys. On iOS the field is now allowed to be written, and whatever changed is passed to the terminal (`apps/web/src/terminal/jamo-input.ts`). A word is sent all at once when it ends, and until then it is shown underlined at the cursor |
| A word after a space or English broke up again | Not only Korean but all characters, spaces, Enter and deletions are now written to the field |
| Pressing space twice made iOS insert a period, turning `ls  a` into `ls. a` | Two spaces are sent to the terminal |
| Closing a drawer, rotating the device or opening a diff on the phone lost the commit message being written and the expanded folders (found in review) | They are remembered per worktree. Reloading the app clears them |
| Right-clicking in an iOS terminal deleted what was typed, and using a composing keyboard such as Japanese after English entered the text twice (found in review, confirmed only with tests) | On iOS, input handling is no longer shared with xterm |
| Opening from Needs you in the header, a space notification or a ticket did not close the drawer, and the tab menu at the right edge was cut off (found in review) | The drawer closes and the menu is pulled inside the screen |

The input field of the remote browser and device screens (`KeySink`) was tested with the same text and had no problem.

## Tests

- All the same items as `pnpm check` passed. They were run in parallel parts.
- 32 fake API screen tests (including 8 new tablet and phone tests), 4 PWA tests and 10 real server tests passed. 1 agent answer test was skipped because it needs an option.
- Two tests failed once each. They passed when run again, but the cause was not established.
  - Sign-in test in `browser-phone`: the confirm window did not appear for 30 seconds. Afterwards it passed 7 times alone and once in the full run.
  - `large output does not freeze the screen`: the next command did not run. It passed 5 times afterwards. The `300000` the test waits for is also in the typed command, so the next command may be typed during the output (a remaining risk in [B1a](11-b1a-desktop-terminal.md)).

## Limits to know

- Dictation, swipe typing and the Cheonjiin (천지인) Korean keyboard were not checked.
- Holding a file, browser or device tab shows an empty menu (an existing problem with right click).
- When a drawer opens, keyboard focus stays on the header button.
- A real iPhone or iPad, the app added to the home screen, and the Tailscale address were not checked. The simulator connected through a test relay that only removed `Secure` from the cookie.
- Korean being composed goes to the terminal when the word ends, a shortcut key is pressed or focus leaves. Until then the program does not know the text.
- On a Korean keyboard, `ctrl` then `ㅊ` does not give `ctrl`+`c`. Switch to English first.
- The left list on a tablet keeps the desktop row height, which is low for fingers.
- On the phone, the full Git screen shows the commit graph first, so you have to scroll far down to the changed files and commit field.
- On the registration screen, pressing the register button with the keyboard open only closed the keyboard, so it had to be pressed once more (iPhone).
