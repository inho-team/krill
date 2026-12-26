# krill remote parity design (control everything from phones and tablets)

- Date: 2026-12-20
- Status: approved by the user (2026-12-20). The details of R2 and R3 are checked again when each bundle is planned
- Parent design: [krill design](2026-12-18-krill-design.md)

## 1. Intent

The user currently uses the orca mobile app on a phone and tablet, but it cannot control krill properly. Install krill on the phone and tablet and do **everything that works in krill on the local Mac**. A remote device is not where the work runs but where it is controlled from.

## 2. Goals, non-goals, anti-goals

**Goals**
- For every feature of the krill window on the local Mac, there is a way to do the same on the phone and tablet. The layout may differ to fit the screen.
- The center pane is comfortable to use even on a tablet held in portrait.
- Everything works with fingers alone, without a keyboard or mouse.

**Non-goals**
- A native app and store distribution. If the PWA proves lacking in real use, decide again.
- Access while the local Mac is asleep or off.
- Features the desktop does not have either (Amend, stash, creating PRs and so on). orca lacks them, so they are off on the desktop too.
- Behavior of the Mac app window itself (tray, app menu, caffeinate).

**Anti-goals**
- New features keep going only into the Mac, with remote put off for later.
- A lost phone can get straight to signed-in sites or registering new devices.
- Changing settings remotely cuts off your own connection without your knowing.

## 3. Current differences

| Feature | Phone (640px or less) | Tablet | Bundle |
| --- | --- | --- | --- |
| Layout | Has its own screens | Same as desktop. The sides take 600px, so at 820px the center is about 220px | R1 |
| Safe area, height covered by the keyboard | Safe area works. The keyboard is handled only in browser spaces | Neither is handled | R1 |
| esc, ctrl and arrow key row | Yes | No | R1 |
| Resizing splits | Not applicable | Accepts only mouse events | R1 |
| Tab context menu (continue in CLI, close session, end terminal) | No | Only on right click | R1 |
| File browsing | No | Yes | R1 |
| Git: switching branches, staging per file, commit actions, Commit & push | No | Yes | R1 |
| Split terminals | Last pane only | Yes | R1 |
| Adding and removing devices, phone access, registered devices, Cloudflare, daemon, installing commands on other devices | No | No | R2 |
| Free workflow editing | Create, edit and connect in a step list | Yes | R3 done (app A8f) |
| My browser tabs | Open, control and give back | Yes | R3 (app) |
| Uploading files to a page (my tabs, agent spaces) | Pick photos and files on the phone | Yes | R3 (app) |
| Sending page elements to a chat (my tabs, agent spaces) | Sends the one element pressed | Works only in the Mac window | R3 (app) |

This table was confirmed in the code (`origin/main` `ff3e8c4`). Real iPhone and iPad checks happen in real use of R1.

## 4. Approach

| Option | Pros | Cons |
| --- | --- | --- |
| **A. In the single PWA, fix the layout per width and fill in missing features (chosen)** | One set of screen code. Changing krill on the local Mac carries over to remote | Bound by the limits of iOS web apps |
| B. Send the krill window on the local Mac as video and control it | Features match by themselves | Hard to press on a small screen, slow text input, and it takes over the Mac's screen |
| C. Build a separate native app | Handles notifications and the keyboard better | Two sets of screens to maintain, plus signing and distribution |

The user chose the PWA (2026-12-20).

## 5. Layout

Chosen by width (my call). The same applies when the Mac window is narrowed.

| Width | Layout |
| --- | --- |
| 640 or less | The current phone screens |
| 641–899 | Both side panels become drawers |
| 900–1159 | Left fixed, right as a drawer |
| 1160 or more | The current desktop screen |

```text
Tablet portrait (820)                Left drawer open
┌──────────────────────────┐        ┌────────┬─────────────────┐
│ ☰ krill      Needs 1 ⚙ ▤ │        │ Agents │░░░░░░░░░░░░░░░░░│
├──────────────────────────┤        │ Spaces │░░ (dimmed) ░░░░░│
│ tab | tab | +          ⋯ │        │  …     │░░░░░░░░░░░░░░░░░│
│                          │        │        │░░░░░░░░░░░░░░░░░│
│      terminal · chat     │        │        │░░░░░░░░░░░░░░░░░│
│ esc ctrl alt tab ↑ ↓ ⏎   │        └────────┴─────────────────┘
└──────────────────────────┘        press outside to close
```

- Opening a session, terminal or file from a drawer closes it. Expanding a folder or switching branches does not.
- The shortcut row appears on the touch screens of registered devices.
- Pressing a tab for 0.5 seconds opens the context menu.

## 6. Additions to the phone screens (R1)

- **Files:** a file button in the Spaces header opens the file tree of the chosen worktree full screen. It uses the desktop file panel as is.
- **Git:** the current Changes screen stays as in the mockup, and an `All Git actions` button opens the desktop Git panel full screen. Features are not built twice.
- **Split terminals:** with two or more panes, a pane picker row appears below the tab row. One pane is shown at a time, and phone size applies only to that pane. The `⋮` menu has `Split right`.
- **`⋮` menu:** has the same items as the desktop tab context menu.

## 7. Remote admin and the extra lock (R2, R3)

- For admin features, the screens and API of the Mac window are opened on the external port too, but behind an **extra lock**. It is released with a choice of Face ID, fingerprint or PIN (user decision 2026-12-20). Face ID and fingerprint are verified with a passkey. Once released, it stays released on that device for 10 minutes (my call).
- The PIN is set in the krill window on the local Mac and has at least 6 digits. The server keeps only a hash, and 5 wrong attempts lock that device's PIN until it is released on the local Mac (my call).
- Only a device that released the lock with the PIN can register a passkey. Stealing the cookie alone is not enough. There is no per-device approval step on the local Mac, because the PIN does the same job (changed in the R2 plan on 2026-12-20, my call).
- Without a PIN, remote admin is off. Setting, changing and removing the PIN and releasing a locked PIN are possible only on the local Mac (my call).
- Passkeys are registered separately for each address. If both the Tailscale and Cloudflare addresses are used, register once for each.
- To be locked: adding and removing devices, phone access and Cloudflare settings, registering and removing phones, connecting and updating the daemon, command rights, all of my browser tabs. The server decides.
- Turning off the connection path in use or removing your own device warns "This can be turned back on only from the local Mac" and asks once more.
- **Limit:** a registered phone can already use terminals without the lock, and a terminal can do almost anything on that computer. So the extra lock only keeps signed-in sites and admin screens from opening right away; it does not fully stop a lost phone. If a phone is lost, it must be removed on the local Mac.
- My tabs reuse the screencast and input of agent spaces. In R3 this decision changes "my tabs are used only in the desktop app" in section 5.1 of the browser design.
- A phone with the admin lock released **borrows** one tab. While it is borrowed, the window on the computer shows only "Controlled from the phone". One tab is used by one phone.
  - When it comes back: when the phone gives it back, when the phone does not watch for 10 minutes, when `View here` is pressed on the computer, when the registration is removed, and when the PIN is changed or deleted.
  - A borrowed tab can be used until it is given back even if the lock engages again. Listing, borrowing and opening need a ticket showing the lock was released. Other phones are not even told that the tab exists.
  - New windows the borrowed tab opens in front (sign-in popups) are lent along with it.
  - Alerts and site sign-ins are answered on the phone. Permissions such as camera and location, passkeys and opening other apps are handled only on the computer. Browsing history and saved passwords are not given to the phone.

## 8. Bundles

| Bundle | Content | Done when |
| --- | --- | --- |
| **R1** | Tablet layout and touch; files, Git and splits on the phone. The server is not changed | The user installs it on an iPad and a phone, uses it for a day and gives feedback |
| **R2** | Extra lock and remote admin | A new device is added and the daemon updated from the phone |
| **R3** | My browser tabs, free workflow editing on the phone (done as app A8f) | My signed-in tab is opened and used from the phone |

R2 and R3 are planned separately after R1 feedback.

From now on, a design that adds a screen feature states "how it works on phones and tablets". Ask the user before leaving something out of remote.

## 9. Verification

- Run screen tests at widths 390, 820, 1024, 1180 and 1440. The existing mockup coordinate tests at 390 and 1440 must pass unchanged.
- Check in Safari on iPad and iPhone simulators. The home screen app, on-screen keyboard and real touch feel are checked on the user's devices.

## 10. Left to the builder

Drawer animation, icon shapes, splitting components, the structure of the passkey verification code.
