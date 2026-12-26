# Moving internal names from krill to pitter

User decision (2026-12-24): change all remaining internal names too. The ticket number `KRL-n` stays, so that existing links and records do not break.

## Principles

- Split the PRs by stage, and merge the next stage only after the previous one passes on main.
- Use the new names but also read the old ones. Code that reads an old name has a comment saying how long it is needed.
- Stored data is copied, not moved. The original is not deleted.

## Stages

| Stage | What changes | Handling of old names |
| --- | --- | --- |
| A | `@krill/*` packages, type and function names, `window.krill`, IPC names inside the app, the homepage DB | The remote app (Windows) and the Mac's screens can be different versions. The app passes both names, and screens read both. |
| B | The `krill` command, `krill-*` skills, `KRILL_*` environment variables, `x-krill-*` headers, cookies, values stored by screens, the `[krill]` mark, the last-line mark `krill: 끝냄` ("done") | See below |
| C | The data folder, `krill.db`, keychain items, `dev.krill.desktop` | The folder is copied on first run. Encrypted files are opened with the old key and saved again with the new key. |
| D | The daemon (`dev.krill.daemon`, `krill-daemon`), `krill Screen`, pipe names | Install the new one, confirm that it is attached, then take the old one down. |

## Points to watch in B

- A command already installed on another device accepts `krill update` only if the bundle has `krill.mjs` and contains only files with fixed names. The name inside the bundle stays `krill.mjs`.
- Running `krill update` once with the old command changes only the body and the new skills. The new body tells you to run it once more, and the second time it places the `pitter` launcher and clears the old skills.
- On Windows, a running `krill.cmd` cannot be swapped. The content of the `krill` launcher does not change by a single character.
- The mark in an installed launcher (`Managed by krill install`) tells whether it is ours. Both the new and the old mark count as ours.
- The user's global guidelines use `[krill] 다른 에이전트가 맡긴 일입니다.` ("Work handed over by another agent.") as the condition for permission to edit files. Before changing the mark, put the new mark in the guidelines first. Check the guidelines on other devices that run agents too.
- An agent may receive the old text and answer it, so both names are read for the last-line mark.
- If the cookie name of registered phones changes, they have to register again. The old cookie is still read.

## Points to watch in C

- The data folder is copied once, only when the new folder is empty. Everything is copied to a sibling folder and then renamed, so a half-copied folder is never used even if it is interrupted. If the previous app is running or the copy fails, it says so and exits. Starting empty would look as if the settings were gone, and the next run would not copy either.
- The old folder also holds the daemon's folder. The daemon moves in D, so it is not copied.
- macOS keychain items follow the app name, and one process cannot use two names. If the new key does not open a file, the same app is started once under the old name to open it. The next save locks it with the new key.
- If the app's signature has changed, macOS shows a confirmation window when the old key is opened.
- Because the app identifier changes, macOS may ask for the microphone and notification permissions again. The Windows installer uses the same `guid` as the old app, so it installs in the same place.
- The command folders on other devices (`krill-cli`, `krill\cli`) are not moved. The content of the old `krill` launcher cannot change, so the two commands would look at different folders. They move together when the old command is removed.

## Points to watch in D

- The Screen Recording and Accessibility permissions of `krill Screen` are tied to its identifier, so the user has to grant them again on that Mac.
- The Windows daemon holds terminals in real use. Change it only when no terminal is open.
