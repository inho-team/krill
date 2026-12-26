# Browser control and sign-in (stage 3) results

- Date: 2026-12-19
- Design: [krill browser design](../superpowers/specs/2026-12-19-krill-browser-design.md) sections 4.1, 7 and 9, plan: [stage 3 plan](../superpowers/plans/2026-12-19-krill-browser-3-control.md)
- Checked on: the local Mac, Electron 45.8.2. The tests used test pages in the repository and a temporary user data folder.

## What was built

- **Taking over and handing back:** when the user takes over a space, the current action and all remaining ones stop. A stopped run does not continue after the space is handed back; the agent has to start again.
- **Approval:** when an agent asks for a sign-in, a handover (`handoff`), or the camera, microphone, location or clipboard reading, the space stops and a card appears on screen. It can be answered only on the krill screen, not with the command token.
- **Sharing sign-ins:** only the cookies and localStorage of allowed sites are copied from my tabs to that space. The scope is the registrable domain (asking for `app.example.com` gives `example.com`).
- **Saving my sign-ins:** cookies and localStorage are encrypted with a krill-only keychain key and kept in one file. They are saved only in the installed app.
- **Commands:** `krill browser login`, `handoff` (exit code 3), `wait` (0 continue, 3 still waiting, 1 rejected or ended), `create --login`, `finish --keep`.

## Confirmed

| Item | Result |
| --- | --- |
| Taking over while clicks, keys and drags run without pause | In all 5 tries, 0 inputs reached the page after the takeover |
| Taking over during a run with the bundled `krill` command | Exit 3, with the number of finished actions and the command to wait with. After handing back, `wait` ends with 0 and it can run again |
| Sign-in only in approved spaces | Only the allowed space was signed in to the test site. Another space, and another site in the same space, were not |
| A new sign-in made in a space | On handing back, only the chosen sites are saved to my browser |
| Quitting and restarting | My sign-ins remain, the file mode is 600 and values are not visible as they are (with a test key) |
| Commands after a rejection, a timeout and `finish --keep` | Exit 1, 3 and 1 |
| Real Google sign-in | The user signed in personally in my tabs of the stage 2 installed build. The screen and values were not looked at |

Keychain encryption was confirmed only with a separate test app. Saving and restoring in the product code was confirmed with a test key; the real keychain has to be checked after installation.

## Found and fixed in review

All were first reproduced with a failing test.

| Problem | Fix |
| --- | --- |
| A page being opened closes at the moment of a takeover or a permission request | A page stopped by a change of control is kept |
| A sign-in saved on hand-back without opening my tabs disappears on quitting | The store is opened first, and the moved localStorage is also put on the list to save |
| localStorage changed without a page navigation is not saved on quitting | It is always read again and saved on quitting |
| One stuck tab blocks saving all sign-ins | It waits up to 1 second per tab and then uses the value noted earlier |
| A site used before answering the keychain window overwrites the saved value | The same site is merged item by item |
| With a page whose server does not answer, taking over and handing back do not finish | It waits up to 3 seconds, and on hand-back a navigation that has not opened is stopped |
| Rejecting while copying after an approval reports a rejection but the sign-in goes in | It cannot be answered again while copying |
| A site's copy button is blocked in a space taken over | It is allowed while the user is in control |
| Briefly failing to capture the screen reported an opened page as a failure (failed once in CI) | It captures again, and even if that never works the navigation counts as a success |

## Limits to know

- Because of the adhoc signature, macOS shows a confirmation window once on the first read after a reinstall. If refused, it starts without sign-ins and the saved file stays.
- Sites that keep the sign-in only in IndexedDB can be neither saved nor shared.
- Permissions other than camera, microphone, location and clipboard reading (notifications and so on) are refused without asking.
- A space waiting for an answer shows only as a badge in the Agents list. Notifications, the Needs you count and the phone screen come in stage 4.
- ⌘R does not work in a space tab. Use the ↻ button.
