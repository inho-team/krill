# Command table (P0) and screen capture (P1)

Checked on 2026-12-26. Design: [pitter-cli-parity](../superpowers/specs/2026-12-26-pitter-cli-parity-design.md). Plan: [P0 and P1](../superpowers/plans/2026-12-26-pitter-cli-parity-p0-p1.md). Not checked in the installed app yet.

## The table

`scripts/cli-parity.json` pairs what the screen calls with `pitter` commands. A test assembles the real server, collects the routes of the local window and the phone, and adds the WebSocket request types. A route that is not in the table fails `pnpm check` with its name. We confirmed this by adding a made-up route.

| Kind | Entries | Meaning |
| --- | --- | --- |
| `command` | 30 | Works with a command today |
| `user` | 54 | Approval, registration, locks: only the user does it, so there is no command |
| `screen` | 46 | Only makes sense on the screen, such as fitting the size or subscribing |
| `todo` | 210 | No command yet: P2 20, P3 22, P4 34, P5 134 |

Of the 340 entries, 325 are collected automatically and 15 (separate sockets and desktop menus) are written by hand. Of the 240 that need a command, 30 (12.5%) have one.

Only names are collected. When one route does several things, like `POST /bot-tools`, the check does not see a new action inside it.

## Screen capture

| Command | What it does |
| --- | --- |
| `pitter capture screens` | Lists the 14 screens |
| `pitter capture shot <screen>` | Takes a picture in the chosen size, language, skin and theme. `--steps` runs actions and takes up to 12 pictures |
| `pitter capture menu app\|tray\|page` | Reads names, shortcuts and enabled state of a menu as text |

The running Pitter opens the sample screen in a hidden browser space. A temporary port gives only the web files, so the screen cannot reach real devices or the API. The space and the port close afterwards.

Checked in the built app:

- All 14 screens were taken, and we looked at the pictures. `chat` first showed the same picture as `home`; it now opens the chat.
- During the captures, `show`, `focus` and `moveTop` of windows, `focus` and `show` of the app, and `popup` of menus were never called.
- The names from `capture menu app` equal the real menu of the running app.
- Killing the command stops the capture and removes the space.

## Good to know

- It is sample data. Do not use a picture as proof that a feature works.
- Parts that only the desktop app has, such as the window frame, the titlebar buttons and real browser tabs, look different or are missing.
- Screens that open from the left bar or the new tab menu do not open in a narrow window. Use `phone-home` for the phone layout.
- There is no video. The skill explains how to join pictures with `ffmpeg`.
- The old name `krill` in the sample data is now `pitter`.

## What it covers of the paused manual recording

The recording that kept raising a window covered 30 menu entries. macOS draws those menus, so none of them can be taken as a picture.

| Result | Entries |
| --- | --- |
| Readable as text (25) | Update check in the app and tray menus, open and quit in the tray menu, 21 right-click entries. The update check appears only in the installed app |
| Not readable (5) | Changing the server (2) and keeping the app in the tray, which only the remote window has; the tray text without devices; adding a misspelled word to the dictionary |

## Not checked

- Taking pictures in the installed app while another app is in use, to see that the front app does not change
- Making one manual scene again with commands only
