# Simulator and emulator pane check results

- Date: 2026-12-19
- Design: [simulator and emulator pane design](../superpowers/specs/2026-12-19-krill-emulator-design.md), plan: [plan](../superpowers/plans/2026-12-19-krill-emulator.md)
- Devices checked: the local Mac (krill server, local orca), the remote Mac (remote orca), the Windows host (Windows orca). A real iPhone or Android phone was not checked (simulators and emulators were used instead).

## What was built

- **orca-client:** a client for orca tunnels (`network.portForward`), wrappers for the emulator RPCs (`availability`, `listDevices`, `attach`, `shutdown`, `button`, `rotate`, `type`; responses validated with zod), an adb client over the tunnel, and scrcpy-server v2.4 (H.264 video and control). Conformance tests create and delete only `krill-conf-sim-*` and `krill-conf-avd-*`.
- **Server:** `GET /api/v1/hosts/:id/devices` (iOS + Android AVD + running adb devices), `POST …/devices/:deviceId/open`, `POST …/shutdown`, and a device WebSocket `/api/v1/device-ws` (video in binary, status and input in JSON). Screens share one display session per device, which closes 60 seconds after the last screen leaves. If the tunnel drops, it reattaches for up to 30 seconds. Slow screens get only the latest frame. For an AVD that is off, it waits while orca starts it (attach limit 240 seconds) and, before scrcpy, waits up to 180 seconds for `sys.boot_completed`. If an iOS screen stops for 10 seconds, it checks the orca list to see whether the device is off.
- **Mac window:** `+` → `New simulator` → choose a device → device tab. The toolbar has home, back (Android), rotate, keyboard, copy device id and shut down (press twice to confirm). iOS is drawn from JPEG and Android with the WebCodecs `VideoDecoder`.
- **Phone:** `+` sheet on the session screen → `New simulator` → simulators and emulators of that worktree's device. The screen comes first, with the toolbar below (home, back, keyboard, more). It sends finger touches and the phone keyboard (beforeinput and composition).

## How to use it

1. **Mac window:** `+` in the middle → `New simulator`. Choose the device under `Computer` at the top, then press a simulator or AVD in the iOS and Android lists. An iOS simulator or AVD that is off starts when opened. The first boot of an AVD takes 1–2 minutes, during which it shows as starting.
2. Clicking the screen taps, dragging swipes, and the wheel scrolls. After one click on the screen, keyboard input goes to the device ("Typing goes to the device" in the toolbar). The keyboard button is an on/off toggle, so pressing it after clicking the screen turns input off.
3. **Phone:** in Spaces, the worktree's `+` → `New simulator`. The keyboard opens with the keyboard button in the toolbar (so that it does not appear on every tap).
4. An agent controls the same device with the id from the copy device id button (`orca emulator … --device <id>`, `adb -s <serial>`).

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` | Passed (protocol 33, orca-client 113, web 242, server 171, desktop 9) |
| Fake API e2e (`e2e/device-mock.spec.ts`) | 3 passed: choose → tab → a fake JPEG is drawn on the canvas (pixels), a click is recorded in the fake API as touch begin and end (0.5, 0.5) and home as a button, with the CPU slowed 10 times the picture still changes more than 3 times in 3 seconds and input arrives, toolbar position on a 390×844 phone |
| Real e2e (`KRILL_E2E_HOST=<device> KRILL_E2E_DEVICE=1 [KRILL_E2E_ANDROID=1] playwright test device`) | 3 passed (4.0 minutes after the final fixes): in the Mac window, open a newly created `krill-conf-sim-*` and press where the settings icon is → screen changes → home button → home screen; the same check on a phone (390×844, registered on the remote access port); on Android `krill-conf-avd-*` (API 36), swipe up → app drawer (changes only if H.264 deltas are really decoded) → home → shut down ends the emulator process |

- The real e2e server (`e2e/real-server.ts`) filters the device list to devices with the `krill-conf-` prefix. A running adb device also appears only if its AVD name has the test prefix (emulators of other sessions stay hidden).
- Screen changes are detected by shrinking the canvas to 32×64 cells and comparing brightness. The top 8% (clock) is left out.
- In the final fixes the e2e was made less flaky. The launcher of a new AVD ignores the first swipe up or adds dock icons late, changing the home layout, so the swipe is repeated up to three times and returning home is judged as "left the drawer" (the same failure was confirmed with the code before the fix). If a usage alert from the orca in real use covers an item in the phone sheet, it is closed first.

## Measurements

Measured by connecting Playwright Chromium (1440×900) on the local Mac to krill on the local Mac (isolated server).

| Target | Open → live | fps, still screen | fps, moving screen | Tap → screen change, median (10 times) |
| --- | --- | --- | --- | --- |
| iOS, local Mac, running simulator | 0.8 s | 4.8 | 22.0 | 302ms (216–1379) |
| Android, local Mac, API 36 | 1.6 s | 25.4 | 35.8 | 149ms (141–173) |
| Android, remote Mac, API 35 | 1.6 s (after booting) | 13.4 | 17.9 | 580ms (400–1081) |
| iOS, remote Mac, iOS 26.5 | 1.6 s | 4.7 | 24.2 | 359ms (268–415) |

- fps is the number of video messages received on the device WS. For the moving screen, opening an app and going home were repeated for 8 seconds.
- Latency, by the page clock, runs from finger up (tap) on iOS and from the start of the swipe up on Android until the first picture in which 20% of the canvas cells (10% on Android) changed. The iOS value includes the start of the app opening animation.
- **What happened while measuring remote iOS:** `xcode-select` on the remote Mac pointed to CommandLineTools, so orca could not use `simctl`. It was fixed with `sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer`. orca `availability` reports `iosReady: true` even in that state, so krill only showed that there were no devices (remaining risk). Measuring remote iOS also revealed a defect, now fixed, where the server connected to serve-sim on a local port instead of the tunnel (`agent: false`). On local iOS it had been hidden by serve-sim on the same port of the local Mac. Measured again, the values were almost the same: 1.05 s | 4.7 | 21.3 | 357ms (317–405). Latency was measured from `pointerup`, after opening and closing the app once to leave out the first launch delay.

## Devices with Windows or without the Android SDK

- **Windows host:** orca returns `platform: win32` and `iosReady: false`. The device picker has no iOS group, and the Android group shows "Android SDK not found. Install Android Studio and set ANDROID_HOME." While measuring, a defect was found and fixed where the same Android text also appeared in the iOS group (below).
- **Local Mac:** the Android SDK is in `/opt/homebrew/share/android-commandlinetools`, but orca looks only in `ANDROID_HOME` (a path that does not exist) and `~/Library/Android/sdk`. orca on the local Mac therefore says there is no SDK, and the krill device picker shows the same text for Android on the local Mac. Fixing the Android SDK path in orca settings (`androidSdkPath`) or `ANDROID_HOME` makes it appear. The real e2e overrides only this decision with `KRILL_E2E_ANDROID=1` and found the test AVD through adb over the tunnel.

## Confirmed on real devices

| Item | Result |
| --- | --- |
| Shutting down Android | It first calls orca `emulator.shutdown` (`adb emu kill` on that device). Remote (the remote Mac): shutdown 204 → within 15 seconds shutdown in the orca list, no qemu, and the quickboot snapshot was saved correctly so the next open was live in 8.7 seconds. `reboot -p` from Task 9 does shut down, but a quickboot AVD saved the shutting-down state as a snapshot for about 2 minutes, and the next boot read that snapshot and got stuck with adb `offline` (orca refused after 180 seconds). `reboot -p` is therefore used only when orca refuses. The local e2e also passed including shutdown. If the running emulator cannot be found, a 404 `not_found` notice appears |
| iOS special keys (serve-sim `0x06` HID frames) | Work. In the Spotlight field, `1234` → Backspace → `123` → ← then `9` → `1293`, and Enter runs the search |
| iOS characters (`emulator.type`) | Digits work. Latin letters come in as Korean letters (`ab` → `뮤`). orca `typeSimulatorText` (simulator-text-input.ts) uses key input if it judges the hardware keyboard layout to be US, and paste otherwise. `ab` becoming `뮤` means that it took the key input path, so the cause is more likely the Korean input method inside the simulator than the hardware layout (not confirmed). Korean (`한글`) is not US text and takes the paste path, but it did not reach the field even though orca answered success (cause not confirmed) |
| Android H.264 (real Chromium) | Works. The screen changes with swipes and home both locally and remotely (e2e and measurements) |
| Opening an AVD that is off by starting it with attach (remote Mac, after the final fixes) | Works. First boot of a newly created `krill-conf-avd-*` (API 35): `starting` → live in 95 seconds (720×1600). Starting again without a snapshot: live in 70 seconds. Closing the screen during boot (45 seconds) and reopening: the new session finds the serial through adb and checks `boot_completed` every second (empty → 1 at 61 seconds), live at 62.5 seconds. Before the fix it was `android_boot_refused` after 16 seconds, and `open_failed` when reopened during boot |
| iOS simulator turned off from outside (local Mac, `simctl shutdown`) | Confirmed twice: the live session became `disconnected` 7.9 and 9.4 seconds after `simctl shutdown` started, because the MJPEG response ended (the last frames were at 6.7 and 8.2 seconds, the screen turning off). No frozen screen remained, so the new watch (10 seconds) did not step in. Shutdown by orca (`emulator.shutdown`) also stops the serve-sim helper (orca code) |
| The scrcpy jar in the desktop build | In the app made with `pnpm --filter @krill/desktop dist` (not installed), the sha256 of `Contents/Resources/scrcpy/scrcpy-server-v2.4` equals the pinned value. The Android pane was not actually opened in the installed build |
| Hidden tabs | Switching to another device tab took the hidden tab's session from 1 screen → 0, and the session closed after 62 seconds. Selecting it again continues with a new session |
| Newly created simulator | Right after the first boot it once ignored the home button although it received it (no error); a dozen or so seconds later it worked. The e2e presses again until the home screen appears |
| Phone keyboard (Android) | On an Android emulator (API 36 google_apis, Chrome 133, Gboard) connected to the remote access port with `adb reverse`, the krill phone screen was opened. In a tab with the iOS test simulator, Spotlight was opened with real touches (`adb shell input tap`) and Gboard keys were pressed: `l`,`l`,⌫ → krill sent `text l`, `text l`, `key backspace` once each (no duplicates). `한글` on the Korean two-set layout → sent once as `text` when composition ended (language switch, space or Enter) |
| Phone keyboard (iOS Safari) | Not done. Xcode on this Mac has no Simulator app screen (same as B1c), so tapping and typing in Safari in the simulator would have to be done by coordinates through another krill screen. It could not be finished in time, so only Android Chrome was checked |

## Fixed after measuring

| Found | Fix | Test |
| --- | --- | --- |
| On iOS, deleting right after typing changed the order. `7`,`8`,⌫ at 100ms intervals → `78`, at 400ms intervals → `8` | Characters go through the orca RPC (slow) while keys and touches go through the serve-sim WS (fast) and overtook them. Each session now has an input queue that sends after the previous input finishes. After the fix both cases give `7` | `ios keys wait for earlier text so typing order holds` (RED → GREEN) |
| The iOS group in the device picker for Windows showed the Android SDK text | On anything but a Mac, the iOS group carries no text, so the group is hidden | Check with the real text added to `list on windows host hides ios` (RED → GREEN) |
| Android could not be opened in the desktop build (the jar path in the bundled main pointed to `app.asar/vendor`) | The jar and notice are shipped in extraResources `scrcpy/` and passed as `scrcpyJarPath` | `apps/desktop/test/scrcpy-jar.test.ts`, `reads jar from given path and checks its hash` |
| Opening an AVD that is off was refused after 16 seconds, and reopening during boot gave `open_failed` | attach limit 240 seconds (the orca value), refused only when orca answers with a failure, waiting for boot completion before scrcpy (180 seconds, then `boot_timeout`) | `attach waits as long as orca boots a device`, `android waits for boot_completed before scrcpy` and 4 more |
| Turning iOS off from outside could leave a frozen screen (review finding) | If there is no JPEG for 10 seconds, the orca list is checked, and only if the device is off is it `disconnected` | `ios with no frames for 10s and device not booted goes disconnected` and 2 more |
| After shutting down with `reboot -p`, the next boot got stuck `offline` (measured this time) | orca `emulator.shutdown` first, `reboot -p` only when refused | `shutdown asks orca to power off android` and 3 more |
| 204 even when the emulator to shut down was not found | 404 `not_found`, with a notice on screen | `shutdown of android that is not running fails`, REST test |
| No limit on the H.264 decode queue | At 8 (the orca value) frames are dropped until the next key frame | `full decode queue drops frames until the next key frame` |
| The log of a failed open did not say why | It keeps only the name, adb state, orca code and errno (no raw text). Conformance test logs also show the kind instead of raw text | `open failure log names the cause kind but no raw text` |
| Remote iOS failed with `open_failed` (ECONNREFUSED). When the screen request also has `agent: false`, Node 26 ignores `createConnection` and connects to the local `streamPort` instead of the tunnel (hidden on local iOS because serve-sim on the local Mac uses the same port) | `agent: false` was removed so that it connects through the tunnel stream. The input WebSocket does not have this defect because `ws` uses `createConnection` | A test that remote iOS receives through the tunnel instead of connecting directly to streamPort (RED → GREEN) |

## Remaining risks

- **Korean and Latin characters on iOS:** this relies on orca `emulator.type`. If the input method in the simulator is Korean, Latin letters turn into Korean letters (assumption, not confirmed), and Korean does not go in. How to avoid it for now: set the simulator keyboard to English (Settings → General → Keyboard). To try in the next bundle: always paste by passing `paste: true` to `emulator.type` (an argument orca accepts).
- **Fallback for shutting down Android:** if orca refuses and it is shut down with `reboot -p` (when that orca cannot find the SDK), the next boot of a quickboot AVD may get stuck. In that case, use Cold Boot in Android Studio or delete the snapshot.
- **Devices without a running adb server:** opening first looks for the serial through adb over the tunnel, so if that device has no adb server, `adb_not_running` ("please start it") comes before orca is asked to start it (confirmed in the code, not measured).
- **iOS with `iosReady` true but no devices:** if Xcode is not selected on the device, orca answers `iosReady: true` but lists no devices. krill only shows that there are none and cannot show why.
- **Android still screens:** a screen that dropped a delta can freeze for up to about 5 seconds until the next key frame (scrcpy 2.4 has no key frame request).
- **Composition on the phone:** Korean Gboard keeps a whole word in composition, so nothing goes to the device before a space or Enter.
- **Alerts covering the sheet:** on the phone, a usage alert (`Weekly limit 100%`) covered the lower items of the device picker sheet and intercepted taps (confirmed with Playwright).
- **Keyboard button:** in the Mac window, clicking the screen already turns input on, so pressing the keyboard button afterwards turns it off.
- Minor items deferred (review record): if only the iOS input WS drops, it is not reopened; it notifies once and discards input; a tunnel is opened and closed every time the list is viewed; shutdown error codes and text do not match; when a tab becomes visible again the previous status badge remains briefly; Tab and Escape are trapped in the pane; keydown after compositionend in Safari; compositionend after a line break during composition may send the same characters again; the phone device sheet does not handle open failures; server shutdown can be delayed by up to 10 seconds by the start limit timer.
- Opening the device pane in a krill window on Windows, and browsers on a real iPhone or Android phone, were not checked.
