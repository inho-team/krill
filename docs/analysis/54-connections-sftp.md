# Connections C2: files on saved servers (SFTP)

Checked on 2026-12-25. The design is section 5.3 of [pitter-connections](../superpowers/specs/2026-12-25-pitter-connections-design.md) and the plan is [C2](../superpowers/plans/2026-12-25-pitter-connections-c2.md). FTP and FTPS are not available yet.

## What can be used now

| Where | Contents |
| --- | --- |
| Computer | Choosing "Open files" in a connection's menu shows folders on this computer and on the server side by side. Drag and drop, selecting several, moving with the keyboard, new folder, changing names and permissions, deleting and editing text files work. The transfer list is below |
| Phone app | More > "Connections" has "Open files" for each server. Uploading photos, videos and files, downloading and opening in another app, new folder, changing names and permissions, deleting and editing text files work. Transfers started on the computer can be viewed, paused, resumed and cancelled |
| Both | If the connection is closed, it asks for the fingerprint or password and continues what it was doing |

## Confirmed on phones

Checked by connecting to the SSH server in the test server (`pnpm --filter @pitter/mobile fake-server`). The files are in a temporary folder on this computer.

| Check | iOS simulator | Android emulator |
| --- | --- | --- |
| Connect with a password and view the list | Yes | Yes |
| Upload | A photo and a 44MB video. Contents identical | One file. Contents identical |
| Same name: new name, overwrite | Yes | Not done |
| Upload to a folder without write permission: the reason appears, and it uploads again after the permission is fixed | Yes | Not done |
| Download and open in another app | Yes. Stopping while receiving 1GB, and receiving all of it | 30MB |
| New folder, delete | Yes | Yes |
| Change permissions | Yes | Only viewed the window |
| Connection drops while renaming: reconnects and continues | Yes | Not done |
| Connection drops while saving an edited text file: reconnects and saves | Yes | Yes |
| File changed by someone else while editing: merge both contents | Yes | Not done |
| Production server: opens only after unlocking with the management PIN | Yes | Yes |
| Deleting a folder on a production server requires its name | Yes | Not done |
| Resuming a 1GB transfer | Yes | Yes |
| Pausing and cancelling a transfer. Cancelling removes the partly uploaded file | Yes | Not done |
| Messages for a folder without permission and a file that is not text | Yes | Not done |
| Cancelling in the connect window: the window does not keep reappearing and "Try again" stays | Yes | Not done |

## Confirmed on a real server

On 2026-12-26 it connected over VPN to the OpenSSH server of a macOS 26 machine. One round trip was 7–157ms (23ms on average). It was checked through the API of the Pitter server, not the screen, and the results were compared with `ssh` and `shasum`, which are independent of Pitter. Only a test folder was made, and it was deleted at the end.

| Check | Result |
| --- | --- |
| Connecting with a private key file, asking about a first-seen host key | Yes. The fingerprint asked about matches `known_hosts` on this computer |
| Uploading names with Korean, quotes, `$` and spaces, and a folder of 202 files | Yes |
| Uploading 300MB, pausing and resuming on the way | Yes. While paused the final name is not visible, and the hash matches at the end |
| Downloading 300MB and a folder | Yes. The hash of the 300MB file matches |
| Asking about the same name, cancelling while uploading under a new name | Yes. No temporary file remains |
| Editing a text file, refusing to save a file changed in the meantime, keeping permissions | Yes |
| Refusing to rename to an existing name, message for a folder without permission, counting and deleting | Yes |

Folders with many small files were slow. Each file takes about eight round trips to the server, and they were moved one at a time. Files up to 256KB are now moved eight at a time.

| Uploading about 200 files | Time |
| --- | --- |
| Before the fix (202 files) | 32 s |
| After the fix (202 files, twice) | 4.8 s, 4.0 s |
| The system `sftp` (200 files, twice) | 7.1 s, 6.9 s |

## Memory

A build of the desktop app (not the installed one) was started, and the RSS of all its processes was added up. The server was a test SSH server on the same Mac.

| When | Total | Main | Screen |
| --- | --- | --- | --- |
| Before opening a files tab | 567MB | 244MB | 180MB |
| After opening | 586MB | 247MB | 192MB |
| Folder with 20,000 files | 600MB | 259MB | 194MB |
| Uploading 1GB (at the peak) | 717MB | 369MB | 196MB |
| After uploading 1GB four times | 745MB | 385MB | 212MB |
| 30 seconds after closing the tab | 722MB | 362MB | 212MB |

In the first measurement, uploading 1GB with the 20,000-file folder open made the screen grow to 842MB. It drew every row and redrew them on every change of transfer progress. It now draws only the visible rows. The main process does not give back what it grew by in the first transfer, but it did not grow further with repeated transfers.

## Things to know

- Transfers are done by Pitter on the computer. They continue when the screen is closed. After Pitter is restarted they show as paused, and a person resumes them.
- Files uploaded from the phone do not enter the transfer list on the computer. Quitting the app stops them, and they are uploaded again from the start.
- The phone cannot start a new transfer between a folder on the computer and the server.
- Text editing is limited to 2MB. On the phone, larger files do not show "Edit".
- Links inside a folder are not transferred, and it says how many there were. When deleting, only the link is deleted.
- On the phone, registration alone does not show transfers or folders on the computer. The management lock has to be opened.

## Not confirmed

- Connecting to a real server from the screen, a real phone
- The connection to a real server dropping during a transfer (confirmed with the test server)
- Memory of the installed build
