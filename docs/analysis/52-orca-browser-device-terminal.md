# Results of porting the Orca browser, emulator and terminal tabs

As of 2026-12-25. The Orca commit compared is `2bff2a6317e`. The browser and emulator are in `feat/orca-browser-device`, terminals and tabs in `feat/orca-tabs`, and tab groups in `feat/orca-tab-groups`. Terminal contents and chat were handled by `feat/orca-ui`, and the settings screen by `feat/pitter-settings`.

## What was ported

| Area | Contents |
| --- | --- |
| Browser tabs | Address autocomplete, history, find, downloads, zoom, print, developer tools docked in the pane, two-finger back, reopening closed tabs, unloading tabs not in view |
| Profiles and sign-in | Cookies and sign-ins per profile, saving and filling passwords, passkey guidance and choosing a security key account, permission prompts, choosing the browser identity |
| Import | Cookies, history, passwords and extensions from other browsers, cookie JSON, password CSV |
| Extensions | Adding from the web store or a folder, address bar buttons, popups, side pane, context menu items, options page |
| From page to chat | Picking elements, copying text or a picture with C or S while pointing, moving to outer or inner elements, numbers and notes, drawing |
| Pages on devices | Opening localhost of a worktree on another device, previewing worktree files, agent cursor |
| Emulator | H.264 screen, keyboard input, rotation, device picker, choosing the device a new tab opens (default, last, ask every time). The device screen in the phone app receives iOS as JPEG and turns landscape screens upright |
| Terminals and tabs | Dropping files, pasting pictures, writing the clipboard, splitting, moving and zooming panes, detaching a pane into a tab or merging it into another, restarting ended panes, tab name, color and pinning, switching recent tabs, reopening closed tabs, bell alerts, tab groups that split the screen by dragging tabs or from the menu |

## Differences from Orca

### Browser

- Extensions are off by default and turned on per profile. Cookies and site data of a profile with them on are kept on disk unencrypted, because Electron runs extensions only in on-disk sessions. Turning them off moves sign-ins back to memory, and the files left on disk are deleted the next time the app starts. Extensions do not run in device pages, agent spaces or previews.
- Extension import downloads them again from the web store. Extension settings are not carried over. Disabled ones, the old format (Manifest V2) and those outside the web store are left out. There is no button to stop halfway.
- Notes on a page disappear when the tab is closed or the app is restarted. While the card is open, the page is a still picture. Moving between elements with the arrow keys works after picking, while the note is empty.
- Passwords are filled only in the top-level frame. HTTP authentication is not saved. Saving works only in the installed build.
- Only localhost of the device goes to the device; other addresses go out directly from this Mac. LAN and Docker addresses of the device cannot be opened.
- History and permissions are shared by profiles. Partitioned cookies are not imported. sessionStorage of an unloaded tab is lost.
- Preview sharing and the sign-in suggestion strip were not ported.

### Emulator

- Typed characters are sent to iOS as text. The call that matches the keyboard layout cannot be used from paired screens.
- For agents to control devices, `orca emulator` and `adb` are used, as in the [emulator design](../superpowers/specs/2026-12-19-krill-emulator-design.md).
- The suggestion to install the Orca CLI skill and the introduction bubble were not ported.

### Terminals and tabs

- Tab pinning and colors are saved on this screen. The layout of tab groups that split the screen is saved on this screen too. Opening a web link to the side opens it in the neighboring tab group.
- Recent pictures show only those pasted in this window. The bell is known only for panes that are open.
- Moving a pane changes only the layout. The next and previous pane shortcuts follow the order seen on screen.

## Not confirmed

- Installed build: keychain storage, extensions, Touch ID, the macOS camera and microphone permission windows
- Real data: importing from Chrome and Safari (the tests used only made-up data), sign-ins and passkeys on real sites, USB security keys, importing several extensions from the web store at once
- Real gestures: trackpad swipes, dropping files from Finder, picking elements while holding Shift on the keyboard, mouse side buttons
- Phone app: the device screen was checked in the app on the iOS simulator, attached to a fake device (JPEG screen, rotation in four directions, horizontal coordinate of presses after turning to landscape). A real phone, an Android phone, showing a real simulator, and changing from H.264 to JPEG while viewing were not looked at.
- Remote devices: H.264 from devices other than the local Mac, the full flow of opening a development server on a remote device
- Extension shortcuts, exchange with companion apps on this Mac, automatic updates
