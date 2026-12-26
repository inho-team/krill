# Connections C1: saved servers and SSH terminals

Checked on 2026-12-25. The design is [pitter-connections](../superpowers/specs/2026-12-25-pitter-connections-design.md) and the plan is [C1](../superpowers/plans/2026-12-25-pitter-connections-c1.md).

## What can be used now

| Where | Contents |
| --- | --- |
| Computer | "Connections" in the left icon rail shows saved servers by group. Pressing one opens a terminal tab. Tabs of production servers have a red mark |
| Phone app | More > "Connections" shows and opens the same list. Creating, editing, deleting, several terminals, and finding from quick open work too |
| Both | Confirming the fingerprint of a server seen for the first time, a warning for a changed key, answering password, private key passphrase and server prompts, the reason for a failure, reconnecting after a drop |

The two screens share the input rules (`packages/protocol/src/connection-form.ts`). No 390-wide web screen was made, because phones are covered by the native app.

## Confirmed on phones

The test server (`pnpm --filter @pitter/mobile fake-server`) starts two real SSH servers. Connection and authentication are real, and the shell is a temporary shell on this computer.

| Check | iOS simulator | Android emulator |
| --- | --- | --- |
| Accept a first-seen fingerprint, connect with a password and run a command | Yes | Not done |
| Fit to phone size (`stty size`) | Yes (47 columns) | Not done |
| When the server drops, the reason and "Reconnect" appear, and a new terminal opens in place | Yes | Yes |
| Changed key: shows both fingerprints and replaces it after the management PIN | Yes | Not done |
| Production server: open terminals are hidden before the PIN, and it continues with the open shell after the PIN | Opened at once because the PIN was already unlocked | Yes |
| Answering a code asked by the server, message for a server that refused | Yes | Not done |
| Leaving the app and returning after 8 seconds to continue, ending with `exit` | Yes | Not done |
| Creating and deleting a connection, dark screen | Yes | Not done |
| Finding by address in quick open | Not done | Yes |

The password is not sent to a server with a changed key. It is asked for first, but if the key differs it stops before authentication and asks again after the new key is accepted.

## Things to know

- The Pitter server holds the shell. With no screen viewing, it closes after 5 minutes, and it closes when Pitter quits.
- Host keys are stored per address and port, not per connection. With two connections to the same server, the fingerprint is asked only once.
- A device that has never been unlocked from the phone does not even show that a terminal of a production server is open.
- Files cannot be dropped on an SSH terminal. Moving files is covered in C2 (SFTP).

## Not confirmed

- A real server and a real phone
- Opening a terminal with `ssh-agent`, SSH in Pitter on Windows
- Memory of the installed build (with the bundled files, one terminal raised RSS from 73MB to 79MB)
