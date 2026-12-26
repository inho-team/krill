# B3 all settings check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b3-settings.md](../superpowers/plans/2026-12-19-krill-b3-settings.md)
- Branch: `b3-settings`

## What was built

- **Settings dialog** (mockup section 4.9): left menu 220 (General, Connected AI, Daemons · remote, Notifications), 1040×760 at most, z 45. ⚙ in the header and ⌘, open General; the usage chips in the status bar open Connected AI; the plug opens Daemons · remote.
  - General: theme (Dark, Light, System), 4 accent colors, language, terminal font (JetBrains Mono, D2Coding × 12, 13, 14), restoring phone-size sessions (local screen only).
  - Connected AI: engine cards grouped by device (plan, 2 bars with reset text), 3 usage checkboxes.
  - Daemons · remote: device list and status (`Running`, `Connected · 12ms`), `+ Connect remote computer` and `Show pairing QR` (local screen only; pressing one closes settings and opens its dialog).
  - Notifications: 5 checkboxes.
- **Status bar** (section 4.0.6): usage chips (C, X, G; red at 80% or more; `–` if unreadable), refresh (`updated 1m ago`), caffeinate toggle (desktop app only, on by default).
- **Mobile settings** (section 5.13): full screen. Connected AI cards, theme (Dark, Light), language, number of remote daemons, Needs-you notifications, 80% alert.
- **Applying appearance**: html gets the `light` class and `--krill-accent`. Colors and fonts of open terminals change immediately too.
- **80% alert**: when a window passes 80%, one on-screen alert appears (again if it drops and passes once more).
- **Server**: `GET/PATCH /api/v1/settings` (SQLite `krill.settings`; the old format is merged with the defaults), `GET /api/v1/hosts/:id/usage?refresh=1`, and `latencyMs` in the device list. Phones use settings and usage too.
- **orca wrapper**: `orcaUsage` (reads only `rateLimits` of `accounts.list`). Account emails and account ids are neither read nor carried. An unknown `status` value is an `accounts.list` error.
- **Desktop**: caffeinate through Electron `powerSaveBlocker` (`prevent-app-suspension`); its state is in `caffeinate.json` in userData.

## Left out

| Mockup element | Reason |
| --- | --- |
| Default model select per engine, `Disconnect`, `+ Connect AI` | This bundle does not use orca RPCs that change accounts. Below the cards a notice says "sign in from the orca app on that computer" |
| `Members on this engine`, `n members` on mobile | In the teams bundle |
| Running servers button and popover | orca has no port RPC. In the browser tab bundle |
| Actual behavior of the 5 notifications, `handoff` and `stopAt50` | Only saved. Applied in the web push and teams bundles (with a notice on screen) |

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` | Passed (protocol 9, orca-client 66, server 78, web 123, desktop 7) |
| Conformance `usage` | Passed on the local Mac, the remote Mac and the Windows host (read only, no `@` in the results) |
| mock e2e | 11 passed (3 added for settings: size, Light reaching the text color of open terminals, chip → Connected AI, plug → Daemons, mobile) |
| Real e2e `settings.spec` | 2 passed on each of the local Mac, the remote Mac and the Windows host (chips, Connected AI device groups, Daemons; settings kept after a reload) |
| Full real e2e (local Mac) | 23 passed |

## Learned from measurements

- `status` in `accounts.list` has three values: `ok`, `unavailable` and `error`. On the Windows host Claude was `unavailable` because it is billed by API key, and Codex was `error` (401) because its token was old. The card shows `Not connected` and one line of the error.
- The `session` (5-hour) window was `null` on all three devices, so the chips show the weekly value (or the 5-hour value once that window arrives).
- The text color of an xterm theme is applied to `.xterm-rows` (the background comes from the outer `var(--bg)`).

## Mockup comparison

Connected AI, General and mobile settings were captured at 1440×900 and 390×844 and compared (captures are not committed). The `%` in the chips looked detached because of the button gap; it is now grouped with the number.

## Final review changes

| Finding | Fix | Test |
| --- | --- | --- |
| With the System theme, open terminals stay dark when the OS brightness changes | The settings provider exposes the actual brightness (`light`) and terminals repaint with it | e2e `system theme follows the OS into open terminals` |
| When settings saves overlap, a late response or a rollback after a failure erases another save | Only the response to the last request is applied, and on failure the server value is read again | `overlapping patches keep the latest server state` |
| Provider error text may contain an email | `parseUsage` masks emails in error text as `<email>` | A usage unit test that emails in error text are masked |

Minor findings deferred to the next bundle: one slow device delays the usage of the others; a manual refresh that overlaps with polling may be dropped; 79.6% shows as 80% (red) but triggers no alert; the 80% alert reappears on every app start and looks like an error; a disconnected device has no card in Connected AI; the System theme shows as Dark on the phone; the phone has no notice for missing engines.
