# B1c mobile, remote access and phone-size terminal real-use check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b1c-mobile-remote.md](../superpowers/plans/2026-12-19-krill-b1c-mobile-remote.md)
- Branch: `b1c-mobile-remote`
- Installed build: `apps/desktop/dist/mac-arm64/krill.app` (281MB, adhoc signature), reinstalled to `/Applications/krill.app` on the local Mac

## What was built

- **Remote access**: when turned on, the krill server opens a separate listener for remote access on `127.0.0.1:47801`, and `tailscale serve --bg --https=47843` publishes it over https inside the tailnet. Other serve entries (443, 8443 and so on) are left alone. Turning it off removes only the 47843 entry.
- **Device registration**: krill on the Mac issues a one-time code (8 characters, 5 minutes, without 0, 1, O or I) and shows `https://<mac>.ts.net:47843/pair?code=…` as a QR code. When the phone sends the code and a name, the server sets an `HttpOnly; Secure; SameSite=Strict` device cookie (32 bytes; the server stores only its sha256). After 5 wrong codes all live codes are discarded. Removing a device closes its WebSocket with 4401.
- **Phone-size terminal**: when a registered device opens a terminal (regardless of screen width; the server decides by the device cookie), orca `terminal.resizeForClient` (`mobile-fit`) fits it to the phone size. When the last phone leaves, it is restored after the configured number of minutes (default 5), or not at all if "Keep phone size" is on. The desktop pane shows a `Phone size 48×16` strip with a `Restore` button.
- **Mobile screens** (mockup section 5): the Spaces tab screen (needs-help and in-progress groups, device → repository card → worktree → terminals and agent sessions, floating bottom tabs), the session screen (two-line header, tab bar, `+` new tab sheet), the terminal key row (`esc ctrl alt tab ↑ ↓ ⏎`; ctrl and alt apply to the next character once), and the mobile variant of the agent view (no avatar, bubble r14 82%, approval buttons h44).
- **Desktop settings**: ⚙ in the header and Settings in the app menu open the "Phone access" dialog (on/off, Tailscale status and address, adding a phone with QR, code and time left, registered phones and removal, keeping the phone size and restore minutes). The other settings come in the next bundle.

## How to connect a phone

1. Sign in to the same Tailscale tailnet on both the Mac and the phone (on the Mac, the Tailscale app places the CLI at `/usr/local/bin/tailscale` or similar).
2. In krill on the Mac, open ⚙ in the header → turn on `Allow phones over Tailscale`. It is ready when `Tailscale connected` and the address appear.
3. Press `Add phone` and scan the QR code with the phone camera. On the registration screen that opens, enter a name for this phone and press `Add this phone` (the code works only once, within 5 minutes).
4. After that, opening the same address in Safari on the phone goes straight to the Spaces screen. Remove a phone from the phone list in the same dialog.

## Phone size conformance (Task 2)

`KRILL_CONFORMANCE_HOST=<device> pnpm --filter @krill/orca-client conformance phone`

| Test | Local Mac (1.4.310) | Remote Mac (1.4.295) | Windows host (1.4.295) |
| --- | --- | --- | --- |
| `mobile-fit` changes to phone size and `restore` reverts it | Passed | Passed | Passed |
| Input while at phone size | Accepted only from the desktop client | Accepted only from the desktop client | Accepted only from the desktop client |

- While at phone size, all three devices rejected `type: 'mobile'` input with `runtime_error … mobile_input_floor_unavailable` and accepted `type: 'desktop'` input. This is the opposite of B0. The server therefore sends input as desktop first and, if rejected, once more as mobile (if both fail, it reports the first error).
- On restore, orca returns to "the size just before the phone attached". krill had already reported the phone size by the time the phone attached, so the e2e showed terminals staying at 48 columns after a restore. The desktop pane now reports its own size again when it receives `terminal.fit` (desktop).

## e2e

`KRILL_E2E_HOST=<device> [KRILL_E2E_AGENT=1] [KRILL_E2E_WINDOWS=1] pnpm --filter @krill/web e2e mobile`

This opens the remote access port of a real krill server (47891) in a 390×844 phone screen. tailscale is a fake runner, and one minute of restore delay is shortened to 2 seconds (`phoneMinuteMs`).

| Test | Local Mac | Remote Mac | Windows host |
| --- | --- | --- | --- |
| `phone pairs with code` | Passed | Passed | Passed |
| `phone opens scratch terminal at phone size` (`stty size` under 70 columns) | Passed | Passed | Passed |
| `desktop restore button restores` | Passed | Passed | Passed |
| `leaving restores after delay` | Passed | Passed | Passed |
| `phone agent tab answers` (PONG) | Passed | Passed | Skipped (not signed in) |

The existing e2e tests were run again too: terminal on the local Mac 5/5, fake API screens 4/4.

## Check over real Tailscale (including simulator substitutes)

- The e2e server was started with `KRILL_E2E_TAILSCALE=real` to turn on real `tailscale serve` (47843). Other serve entries stayed as they were, and stopping the server removed only the 47843 entry.
- `https://<mac>.ts.net:47843/pair?code=…` was opened in **Safari on the iOS simulator**, confirming that the registration screen loads over real https.
- Xcode on this Mac has no Simulator app (GUI), so typing or tapping inside the simulator was not possible. The steps after registration were therefore checked at the same real address with **iPhone 15 emulation in Playwright WebKit**: register → Spaces → new terminal in the test worktree → `stty size` `16 48` → shortcut keys ctrl+c (new prompt) and ↑ (previous command recalled).
- This check found that the notice right after registration showed the default of 5 minutes. It was fixed (the registration response now carries the phone size settings too). After the fix, `restores 1 min after you leave` was confirmed.
- A real iPhone was not checked (project rule: use a simulator or emulator instead).

## Mockup comparison (section 5, 390×844)

`pnpm --filter @krill/web e2e mobile-mock` (fake API, acting as a registered phone)

| Item | Mockup | krill |
| --- | --- | --- |
| Bottom tab frame | x 16, y 762–828 | x 16, y 762–828 |
| Back button | 44×44, y 12 | 44×44, y 12 |
| Tab bar height | 44 | 44 |
| Shortcut key row | padding 6/12 + key h44 + divider 1 | Height 63, at the bottom edge of the screen |
| User bubble radius | 14 | 14px |
| Answer avatar | None | None |
| First terminal line | `Phone size · restores 5 min after you leave` | Same (with the configured minutes) |

Differences: the mockup shows the daemon address in the mobile repository header, while krill shows the device name as a label above the repository (addresses are not shown on screen). `+ New worktree`, the Git button and the search button in the mockup are outside the scope of this bundle, so they are missing.

## Decisions made

- Input while at phone size is sent as the desktop client (measured on three devices).
- 0, 1, O and I are left out of registration codes.
- After 5 wrong codes, all live codes are discarded.
- The remote access listener opens on 127.0.0.1 even without Tailscale (the e2e uses it).
- The device whoami and registration responses carry the keep-phone-size setting and the restore minutes (for the notice text).
- Settings in the app menu and header open the phone access dialog. On the wide screen of a registered device the "next bundle" notice stays (the remote settings API exists only in the local window).
- On phone screens, a split terminal tab shows only its last pane.
- The mobile settings sheet changes only the language (the device cookie is not given permission to change settings).
- Tapping the Teams or Tickets bottom tab or the Browser item shows a "next bundle" notice.
- How to connect a phone is kept in this document (the repository does not have a top-level README yet).

## Fixed after the final review

- If a detach or disconnect arrives while an attach is pending, the late attach is discarded (it could leave the terminal stuck at phone size).
- Size changes of a terminal attached from a phone are not sent as a desktop viewport even after Restore.
- A registered device attaches as a phone even in landscape (>640).
- The socket of a removed device accepts no more messages and is closed after 1 second.
- orca devices cannot be added or removed from a phone (403).

## Remaining risks

- Browsers on a real iPhone or Android phone were not checked. The e2e does not cover what happens when the software keyboard reduces the terminal height (refitting the phone size).
- Interaction inside the simulator was replaced by WebKit emulation. It may differ from real keyboard input in iOS Safari (the xterm input field).
- A terminal that had no desktop screen before the phone attached may stay at the size recorded by orca (phone size) on restore. It is corrected to its own size when a desktop pane attaches again.
- The phone agent test was skipped on the Windows host because Claude Code and Codex are not signed in there.
