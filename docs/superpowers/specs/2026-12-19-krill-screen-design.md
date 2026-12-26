# krill screen module (remote desktop) design

- Date: 2026-12-19
- Status: approved by the user (2026-12-19)
- Parent designs: [krill design](2026-12-18-krill-design.md), [krill daemon design](2026-12-19-krill-daemon-design.md), [simulator and emulator pane](2026-12-19-krill-emulator-design.md)
- Sources: test on 2026-12-19 (section 3 below). The test code is in `spikes/remote-desktop-probe/` (throwaway test, not committed)

## 1. Intent

View and control another computer's whole screen smoothly in a krill tab. Handle what a terminal cannot do (settings windows, permission windows, GUI apps) without going to that computer.

The screen feature is a module of the krill daemon, turned on and off per device (user's suggestion 2026-12-19). When it is off, no program that accesses the screen runs.

This changes the daemon design's non-goal "shipping a daemon for macOS" (user approval 2026-12-19). **The macOS daemon handles only the screen module.** macOS terminals stay with orca.

## 2. Goals, non-goals, anti-goals

**Goals**
- View and control the remote Mac's screen from krill on the local Mac and the phone.
- Moving content runs at 30 frames per second or more, and a key press shows in about 0.1 seconds.
- Korean input works as if sitting at that computer.
- It can be turned on and off per device and is off by default.

**Non-goals**
- Sound, dragging files, printers, game pads
- Viewing several monitors at once (main monitor only)
- The screen before login and access right after a reboot
- Linux
- Windows and clipboard sharing in the first bundle

**Anti-goals**
- Someone can view or control the screen of a device that is turned off.
- Screen video slows down terminals, or terminals are cut off when the screen program dies.
- Keys or mouse buttons stay pressed after a disconnect.
- Latency keeps building up when the network is slow.

## 3. Confirmed

The screen of the remote Mac (M1, macOS 26.5, Wi-Fi) was shown in a browser on the local Mac (Wi-Fi) through the orca tunnel.

| Item | noVNC + macOS Screen Sharing | Our own program (H.264, 1080p) |
| --- | --- | --- |
| First frame | about 1.5 s | 0.56 s |
| Moving content | about 7 per second (scrolling the settings window) | 46–47 frames per second (60fps test window) |
| Median frame latency (capture → draw) | not measured | 16–24ms |
| Median key → screen change | about 130ms (search field) | 120ms (16 times, 61–198ms, test window) |
| Korean | not checked | "안녕하세요" ("hello") composed with the remote Mac's input method |

The two methods used different moving content and key measurements, so the numbers cannot be compared precisely.

- Sending the test window used about 4.5Mbps, and all 5,138 captured frames were sent without dropping any. Program memory (RSS) is about 45MB.
- The orca tunnel reached about 95Mbps and carried a fake 60fps video at 40Mbps. A direct Tailscale connection had a similar top speed.
- Stalls longer than 0.1 seconds happened 7–8 times in 10 seconds. The round trip from the remote Mac to its router spiked to 94ms, while from the local Mac to the router it was at most 4ms. The remote Mac's Wi-Fi link seems to be the cause. Wired has not been measured yet.
- Turning on macOS Screen Sharing by command gives a black screen because it lacks the capture permission. This design does not use Screen Sharing.
- The test program inherited the Orca app's Screen Recording and Accessibility permissions. The permission flow of our own app was not checked.
- When capture started, macOS showed a window asking whether to allow "direct access to the screen". Capture worked even while it was unanswered. What happens after denying it or leaving it for long was not checked.

## 4. Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| **A. A separate screen program the daemon starts and stops (chosen)** | No process when off. If it dies, terminals are not affected. Works without orca | Needs a macOS daemon install and granted permissions |
| B. Capture inside the daemon process | Only one program | The daemon is TypeScript, so it needs a native module, and a capture error cuts off terminals too |
| C. Start the program in an orca terminal (the test method) | Almost nothing to install | Borrows the Orca app's permissions, ends when the terminal closes, and does not work while orca is off |
| D. noVNC or Sunshine | Existing products | noVNC is slow. Sunshine is GPL-3.0, and its sign-in and screens are separate from krill |

## 5. Structure

```
krill screen (local Mac, phone) ─ device WS ─► krill server (local Mac)
                                   │ dedicated screen WebSocket (tailnet, device token)
                                   ▼
                           krill daemon (remote Mac)
                                   │ local socket + one-time token
                                   ▼
                        krill Screen (capture · H.264 · input)
```

- **krill Screen (new, Swift):** captures with ScreenCaptureKit, compresses with VideoToolbox and sends input with CGEvent. The test code is cleaned up and reused.
- **Daemon:** stores whether the module is on, starts and stops the screen program, and relays video and input.
- **krill server:** opens one connection to the daemon's `/v1/screen` per viewing screen and passes frames and input through as they are. Splitting to several screens, dropping frames and measuring backlog are done by the daemon; the server does not create or change `ack`. In return, when the local Mac and a phone watch together, the same video flows twice from the remote Mac to the local Mac.
- **Web:** shares the emulator pane's H.264 playback code and adds the tab kind `screen`.
- Video uses a **different connection** from terminals. If they shared one, terminal input would also be delayed when video backs up.

## 6. Behavior rules

### 6.1 Turning on and off

| State | Meaning | Screen program |
| --- | --- | --- |
| Off (default) | Refuses every screen request | None |
| On | Tabs can be opened | None |
| Viewing | At least one viewer | Running |

- Even when it is on, the program does not run while nobody is watching. It ends 1 minute after the last screen closes (builder's call).
- Turning it off cuts off current viewers right away and ends the program.
- The switch is in the device items in settings. On phones and tablets, the remote admin lock has to be released before changing it; until then only the state is shown (changed in remote parity R2, my call).
- The daemon stores and judges the on state. It does not rely only on values from the server or web.

### 6.2 Permissions (macOS)
- The user grants Screen Recording and Accessibility personally on that computer. krill does not click it for them.
- Without the permission, the name of the missing permission and how to allow it are shown instead of a black screen. If only Accessibility is missing, it opens view-only.
- launchd starts the app directly so that the permission attaches to the krill Screen app. If it is started as a child of a terminal or the daemon, the permission may attach to the parent app. Checked in S1.
- With the current adhoc signature, permissions may have to be granted again each time the screen program changes. The screen program is versioned separately from the daemon and changed only when really needed. When a Developer ID signature is used, this constraint is looked at again.

### 6.3 Video
- The main monitor is fitted within 1920×1080, starting at up to 60fps and 15Mbps on average (builder's call). Frames are sent only when the screen changes.
- When it falls behind, frames are dropped before compression. Late frames are not stacked up.
- One slow screen does not slow the others. Only that screen skips to the next keyframe.
- On a disconnect, it shows that it is reconnecting. A frozen screen is not shown as if it were normal.

### 6.4 Input
- A physical keyboard sends **the position of the pressed key**, not the character. That computer handles Korean composition and shortcuts.
- A phone keyboard cannot tell key positions, so it sends finished characters.
- Shortcuts the browser or macOS takes first (Cmd+Tab and so on) are sent with buttons (builder's call).
- When the connection drops or the tab loses focus, all pressed keys and buttons are released.
- On the phone, two fingers zoom and pan, a one-finger tap is a click, and a long press is a right click (builder's call).

## 7. Security

- The daemon's registration code, per-device token and tailnet-only rules apply as they are. The screen program opens no network port.
- The daemon passes a new one-time token each time it starts the screen program. Connections with a different token are dropped.
- Phones use the existing device cookie authentication. Removing a device cuts off the screen and input right away.
- Screen content, pressed keys and tokens are not left in logs or files. There is no feature to save the screen.
- With the screen module on, anyone who gets into krill can use that computer as if sitting at it. This is stated where it is turned on.
- It cannot stop another program running as the same user on that computer from borrowing krill Screen's screen and input permissions.

## 8. Bundles

| Bundle | Content | Done when |
| --- | --- | --- |
| **S1** | krill Screen app, macOS daemon (screen module only), automatic start at login, turning on and off | On the remote Mac, our own app gets its permissions, and the program appears and disappears as it is turned on and off |
| **S2** | Server connection, web `screen` tab, on and off in settings | The remote Mac is used for real from krill on the local Mac. **Feedback is collected here** |
| **S3** | Phone: zoom and pan, typing text, quality control | Checked on a phone-size emulator and usable at LTE-like speed |
| **S4** | Screen program for Windows (the Windows host) | The Windows host's screen is used in the same tab |

**What must be finished first:** S1 starts only after the emulator pane (`emulator`) and the daemon's remote connection (D2) are merged into `main` (user decision 2026-12-19).

## 9. Verification

- **Performance:** measure 10 seconds at a time with a 60fps test window. 30 frames per second or more and a median key → screen time of 0.15 seconds or less count as a pass. Record wired and Wi-Fi separately.
- **Path:** the test used the orca tunnel. S1 measures the same values again on the daemon path (`tailscale serve`).
- **Off:** screen requests are refused while it is off, and after turning it off no process or local socket remains.
- **Isolation:** force-ending the program while viewing leaves the daemon alive, and it reconnects. On Windows, terminals are checked too (S4).
- **Input:** cutting the connection with a key held down leaves nothing pressed. Check Korean, English, shortcuts and dragging.
- **Locked screen and turned-off monitor:** check what is visible and how much can be controlled, and record it in the results.

## 10. Decided by the user (2026-12-19)

1. Ship the macOS daemon for the screen module only.
2. Allow control, not just viewing, from the phone too.
3. Start S1 after merging the emulator pane and D2 into `main`.

## 11. Left to the builder

The detailed message format, the kind of local socket, idle time constants, and copy and icons for screens not in the mockup.
