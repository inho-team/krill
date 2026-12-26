# krill simulator and emulator pane design

- Date: 2026-12-19
- Status: approved by the user (2026-12-19)
- Parent design: [2026-12-18-krill-design.md](2026-12-18-krill-design.md)
- Sources: two probes on 2026-12-19 ("Confirmed" below). The probe code is in `spikes/emulator-probe/` and `spikes/emulator-tunnel/` (throwaway tests, not committed)

## 1. Intent

View an app under development in an iOS simulator or Android emulator in krill's center pane, press on it and test it. The virtual devices run on machines where orca is running (the local Mac, the remote Mac, the Windows host). krill brings their screen over and sends clicks and keys to them. The same pane appears no matter which computer krill is opened on (Mac window, a later Windows window, phone browser). For example, on Windows you can test with an iOS simulator running on a Mac.

Later, orca's emulator code is to be moved into krill so that it runs without orca (user's plan). So this time too, krill owns the Android screen path itself (user decision 2026-12-19, "number 2").

## 2. Goals, non-goals, anti-goals

**Goals**
- Pick a device from the center `+` menu to open a "device" tab. The tab shows the device screen live, and you control it with taps, swipes, the keyboard and hardware buttons.
- iOS: simulators on the orca Macs (the local Mac and the remote Mac).
- Android: emulators (AVDs) on orca machines that have the Android SDK (Mac or Windows).
- Phone krill shows the same device tab, controlled with a finger.
- Several screens (Mac window and phone) can view the same device at the same time.

**Non-goals**
- krill creating virtual devices itself (user decision 2026-12-19: view and control what orca runs).
- Running iOS directly on Windows (the iOS simulator is macOS only).
- An app build pipeline. Terminals and agents build and install as now (`xcodebuild`, `npx expo run:*`, `orca emulator install/launch`, `adb install`).
- Sound, camera, sensors, real iPhone and Android devices.
- Creating new AVDs or simulators, installing SDKs. Only existing devices can be picked.

**Anti-goals**
- A test deletes or changes a simulator or AVD in real use.
- krill server memory keeps growing when the phone is slow (video backlog).
- After a disconnect, the screen stays frozen with no sign of it.
- The device screen and input are open on an external address without authentication.

## 3. Confirmed (probe on 2026-12-19, orca 1.4.310 on the local Mac, krill pairing connection)

- `emulator.availability`, `emulator.listDevices`, `emulator.listSimulators` and `emulator.list` work over the pairing connection. The Windows host answers `available: false`, `androidSdkMissing`.
- `emulator.attach { device, backend: 'ios' }` boots the simulator and returns the serve-sim addresses: `streamUrl` (MJPEG), `wsUrl` (input), `axUrl`, `streamCodec: 'mjpeg'`. All are `127.0.0.1:3100` on that machine.
- `emulator.tap`, `emulator.button` and `emulator.type` work. `emulator.gesture` is refused with `emulator_no_active` (it seems to be accepted only while an orca screen is watching).
- `network.portForward` (a streaming RPC) can be opened over krill's pairing. It needs the client capabilities `network.portForward.v1` and `network.browserTunnel.window.v2`.
  - serve-sim MJPEG was received through the tunnel. 36fps while booting, 4fps for a still screen, about 2MB/s.
  - A swipe sent through the input WebSocket (`0x03` tag + JSON, coordinates 0..1) worked.
  - Connecting to that machine's adb (5037) through the tunnel and running `host:devices` worked.
  - scrcpy-server v2.4 was pushed and H.264 (576×1280) video was received.
  - orca refuses only its own runtime port, outside addresses and closed ports as destinations.
- According to a comment in the orca code, only the iOS screen is passed to a paired peer (`AttachParams.backend`). krill has to receive the Android screen itself with adb and scrcpy.
- All probes ran within the same local Mac. Remote device latency and a Windows host were not checked.

## 4. Approach

| Approach | Content | Verdict |
| --- | --- | --- |
| **A. One orca tunnel (chosen)** | iOS is started with orca `emulator.*`, and the serve-sim port is brought over with `network.portForward`. For Android, the same tunnel brings over that machine's adb (5037), and the krill server runs scrcpy itself. | Chosen by the user (2026-12-19). Nothing extra to install on remote machines, and when orca is removed later only the tunnel changes. |
| B. A relay server per machine | Start a server such as ws-scrcpy in an orca terminal and bring its port over. | Every machine needs install and cleanup, and that server has no authentication. |
| C. Android on the local Mac only | No tunnel, only on the machine with the krill server. | Android on other machines is left out. |

## 5. Structure

```
Web (Mac window, phone) ──krill WS (video, input)──▶ krill server (local Mac)
                                        ├─ orca RPC: emulator.* (list, start, stop, iOS buttons)
                                        └─ orca tunnel network.portForward
                                             ├─ iOS: that machine's 127.0.0.1:3100 (serve-sim MJPEG, input WS)
                                             └─ Android: that machine's 127.0.0.1:5037 (adb → scrcpy video, control)
```

### 5.1 `packages/orca-client`
- **Tunnel client:** take orca's client tunnel code (about 15 files, 1,660 lines: frame codec, stream state, connection window, heartbeat) and record it with its pinned commit in `NOTICE.md`. It exposes `openTunnel(conn): Tunnel` and `tunnel.open({ host: '127.0.0.1', port }): Duplex`. The two capabilities above are announced on connection.
- **Emulator RPC wrapper:** validates the responses of `availability`, `listDevices`, `attach`, `kill`, `tap`, `type`, `button` and `rotate` with zod. An unknown response raises an error with the method name and value (project rule).
- **adb client:** a minimal client that speaks adb smart sockets (`host:*`, `host:transport:*`, `shell:`, `sync:` push, `localabstract:`) over the tunnel Duplex. It cleans up the direct implementation from the probe. The builder decides whether to use an external library (§10).
- **scrcpy:** take orca's `scrcpy-server-deploy`, `scrcpy-stream-session`, `scrcpy-video-frame-parser` and `scrcpy-control-protocol` and run them over the adb client. The scrcpy-server jar is the same version as orca's (v2.4) and ships in the krill app (Apache-2.0, notice added). The desktop install carries the jar and notice in the app resource folder `scrcpy/` and passes that path to the server (`scrcpyJarPath`), because the vendor relative path of orca-client does not match in the bundled main (final fix).
- **Conformance tests:** on the test machines (local Mac, remote Mac), create test simulators and AVDs, use them and delete them at the end (§9).

### 5.2 `packages/server`
- **Device list:** `GET /api/v1/hosts/:id/devices`. iOS comes from `emulator.listDevices`. Android combines `host:devices` from tunnel adb with orca `emulator.listDevices` (AVD list). Item: `{ hostId, platform: 'ios'|'android', id, name, state }`.
- **Open a device:** `POST /api/v1/hosts/:id/devices/:deviceId/open`.
  - It is not tied to a worktree (user decision 2026-12-19). `worktree` is not passed to `emulator.attach`, so that machine's orca window stays as it is and the active device of its orca worktree does not change.
  - iOS: `emulator.attach { device, backend: 'ios' }` → open the returned port through the tunnel.
  - Android: if the device is off, try starting it with orca `emulator.attach { device, backend: 'android' }`. orca waits inside attach until booting finishes (up to 180 seconds), so krill sets the attach RPC limit to 240 seconds, the same as orca's `EMULATOR_ATTACH_RPC_TIMEOUT_MS` (iOS too). "Start it in orca on that device" (`android_boot_refused`) is shown only when orca answers with a failure; timeouts and connection errors stay `open_failed` (final fix, 2026-12-19). My call: orca has no hidden terminal, so the fallback path would leave a terminal in the user's orca.
  - Before Android scrcpy, check `getprop sys.boot_completed` through tunnel adb every 1 second and keep the state `starting` (or `reconnecting` when reconnecting) until it is 1. Past 180 seconds, it is `error`/`boot_timeout`. This prevents the `open_failed` that happened when a booting device was reopened and the scrcpy server ended right away (final fix).
- **Screen session:** each device has one session, shared by the screens viewing it. The session (tunnel stream, scrcpy) closes 1 minute after the last screen closes. The serve-sim helper and the device are left as they are. Closing the tab does not turn the device off.
- **Turning a device off (my call):** Off in the toolbar turns off the device itself. Both iOS and Android call orca `emulator.shutdown` (for Android, orca runs `adb emu kill` on that machine). `emu kill` connects to the emulator console port (5554 and so on), so krill cannot send it directly through the 5037 tunnel (Task 6 decision). Task 6 used `shell:reboot -p` over tunnel adb, but in the final measurements a quickboot AVD saved the shutting-down screen as its snapshot, and the next boot read that snapshot and got stuck at adb `offline` (2026-12-19). So `reboot -p` is used only when orca answers with a failure (for example, that orca cannot find the SDK). If no running emulator is found, it reports 404 `not_found` (it does not pretend to have turned it off). A confirm button has to be pressed once more, and it says that orca panes and agents using the device are also cut off. krill does not call `emulator.kill` (which stops only the helper).
- **Video relay:** sent as binary messages on the krill WS.
  - iOS: one JPEG at a time.
  - Android: H.264 packets and configuration (SPS and PPS).
  - Bandwidth (my call): Android starts with scrcpy `max_size` 1024 for phones and 1600 for desktop, at a bitrate of 4Mbps (screens share one session, so the first screen that opened it decides). iOS MJPEG is sent as serve-sim gives it (it drops to 4fps on a still screen). If this is not enough on LTE, the next bundle considers recompressing on the server.
  - Only "one latest frame" waits per screen, so a slow screen drops the frames in between. H.264 is dropped until a keyframe.
  - No keyframe is requested after dropping. scrcpy 2.4 control messages have no keyframe request. Instead, a newly attached screen gets the last config + keyframe + the deltas after it, which the session holds, right away. A screen that dropped a delta stops until the next keyframe. scrcpy's keyframe interval is based on frame count, so on a still screen it can stop for up to about 5 seconds (Task 4 observation, Task 6 decision 2026-12-19).
  - The tunnel window is refilled (`settleRead`) when the server has received a frame and put it in the queue. Whatever the screen speed, server memory is bounded to a few frames per device.
- **Input:** screens send `{ type: 'touch', phase, x, y }` (0..1), `{ type: 'key', … }`, `{ type: 'text', text }`, `{ type: 'button', name }` and `{ type: 'rotate' }` over the krill WS.
  - iOS: touch and keys go to the serve-sim input WS, buttons and rotation to `emulator.button` and `emulator.rotate`.
  - Android: the scrcpy control socket.
- **iOS stall watch:** if a live iOS session gets no JPEG for 10 seconds (even a still screen sends about 4 per second), check that simulator with orca `emulator.listDevices`. If it is not on, the state is `disconnected`; if it is on or the list cannot be read, keep the session and wait again. In measurements, MJPEG ended within 6–8 seconds after `simctl shutdown`, so this watch never stepped in. It is a safety net (final fix).
- **Disconnects:** when the tunnel drops, the session state becomes `reconnecting`, a new tunnel is opened and scrcpy is started again. If it cannot attach within 30 seconds, it becomes `disconnected` with a Reopen button.
- **External (phone):** the existing device cookie authentication is used as is. The phone can also open and control device tabs (not blocked the way git actions are).

### 5.3 `packages/protocol`
- `DeviceSummary`, the `DeviceSession` states (`starting|live|reconnecting|disconnected`), input messages and the video frame header (codec, size, whether it is a keyframe) are defined with zod.

### 5.4 `apps/web`
- **Tab kind `device`:** a `New simulator` item is added to the `+` menu (next to new terminal and new agent). It opens a device picker. The orca machine of that worktree is the default, and devices on other machines can be picked too. They are grouped by platform and marked on or off.
- **Device pane:** the screen sits inside a device frame, with a toolbar on top (Home, Back (Android), Rotate, turn on keyboard input, Off). Its look and feel follow orca's simulator pane (`docs/references/orca/src/renderer/src/components/emulator-pane/`, MIT, taking the parts needed).
- **Drawing video:** iOS JPEGs are drawn on a canvas with `createImageBitmap`. Android H.264 is decoded with WebCodecs `VideoDecoder`.
- **Input:** mouse press, drag, release → touch begin/move/end. Wheel → scroll swipe. Keyboard while the pane has focus → keys and text.
- **Phone:** opening a device tab on the session screen draws the device screen to fit the screen width and sends finger touches as they are. The toolbar folds to the bottom.
- **State display:** `starting` (booting), `reconnecting`, `disconnected` (reopen), `error` (reopen), and orca `availability` messages such as no Android SDK or no serve-sim.
  - When the H.264 decoder queue (`decodeQueueSize`) reaches 8 (orca `AVCC_MAX_DECODE_QUEUE`), packets are dropped and drawing resumes at the next keyframe (final fix).
  - Besides the error codes the server sends, there is `decode_failed`, which the screen sets itself. If the H.264 decoder errors several times without output or fails to configure, the screen switches to `error`/`decode_failed` and shows Reopen (Task 7).
- These screens are not in the mockup, so they are built with its tokens and shown at review (the same as the B1 rule in the parent design).

## 6. Core rules
- The web UI does not know the orca, serve-sim or scrcpy formats. It uses only the krill format (§5.3).
- On each machine, that machine's orca actually runs the devices. krill does not create simulators or AVDs.
- The only tunnel destinations are the serve-sim port reported by attach and the adb port (5037). The web cannot choose an address or port.
- Agents control the same device as now, with `orca emulator` (iOS) and `adb` (Android). krill does not tie it to a worktree, so agents give the device id (`orca emulator tap … --device <id>`, `adb -s <serial>`). The device pane toolbar has a button to copy the device id. The krill pane shows the result live.

## 7. Constraints
- iOS works only on macOS orca machines. iOS items are not shown for Windows machines.
- Android needs the Android SDK and an AVD on that machine. If they are missing, the orca `availability` message is shown. The Windows host has no SDK now.
- On a remote machine, tunnel throughput is limited to the stream window (2MiB in v2) ÷ round-trip time. On an older orca without v2 (256KiB), MJPEG may fall behind. If the connected orca does not accept v2, krill warns.
- The pairing tunnel needs the `host-admin` right. krill's pairing already connects with this right (confirmed in the probe).

## 8. Scope of the first bundle
1. orca-client: tunnel, emulator RPC, adb, scrcpy and conformance tests.
2. Server: list, open, screen sessions, relay, input, disconnects.
3. Web: device tab (Mac window), device picker, drawing and input for iOS and Android.
4. Phone: viewing and touching the device tab.
5. e2e and a results document.

## 9. Verification
- **Conformance (local Mac, remote Mac):**
  - iOS: create a test simulator `krill-conf-sim-*`, attach → receive MJPEG frames through the tunnel → a swipe on the input WS changes the screen → kill and delete.
  - Android: create a test AVD `krill-conf-avd-*` and start it → tunnel adb `host:devices` → receive a scrcpy H.264 keyframe → control tap → shut down and delete.
  - The cleanup script prints its targets before deleting and deletes only names that start with the test prefix.
- **Mock API e2e:** device picker, device tab size, drawing fake JPEG and H.264 frames, click → touch message, dropping frames on a slow screen.
- **Real e2e (local Mac):** open a test simulator in a krill tab, tap → the screen changes. The same check at phone size (390×844).
- **Remote:** open a simulator on the remote Mac from krill on the local Mac and measure fps and latency. Record them in the results document.

## 10. Left to the builder
- Whether to keep our own adb client or use a library such as Tango ADB (`@yume-chan/adb`).
- Details of the krill WS binary format for video frames, the idle time constant for screen sessions.
- The device frame art, toolbar icons, and copy for screens not in the mockup (Korean and English).
- The exact message format of the serve-sim input WS (starting from `0x03` + JSON in the probe, settled from the orca code).
