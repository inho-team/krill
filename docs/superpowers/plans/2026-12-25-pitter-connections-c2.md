# Pitter connections C2 (SFTP, FTP and FTPS files) implementation plan

- Status: **SFTP (tasks 1–6) was approved and implemented on 2026-12-25.** [Check results](../../analysis/54-connections-sftp.md). FTP and FTPS (task 7) are settled after using SFTP
- Design: [connections design](../specs/2026-12-25-pitter-connections-design.md) section 5.3
- Previous bundle: [C1 plan](2026-12-25-pitter-connections-c1.md), [C1 results](../../analysis/53-connections-ssh.md)

**Goal:** Upload and download folders of saved servers, and open, edit and save remote configuration files. It works in the Mac window and on the phone.

## 1. Confirmed by testing (2026-12-25)

These were throwaway tests. For SFTP, `ssh2` 2.0.0 was attached to macOS's `/usr/libexec/sftp-server`, and for FTP and FTPS, `basic-ftp` 6.2.8 (MIT, no dependencies) to `ftp-srv` 4.6.3. All ran inside the same Mac with temporary folders.

| Item | SFTP | FTP and FTPS | Meaning for the plan |
| --- | --- | --- | --- |
| Korean names | Works | Works (when the server announces `UTF8`) | Old FTP servers that are not UTF-8 could not be checked |
| Resuming downloads and uploads | Works (same content) | Works (same content) | Include both |
| Remote size right after stopping | Read 0.3 seconds later, resumed the upload, and it was right | **Keeps growing.** 208,928,768 right after cutting, 209,715,200 bytes 1.5 seconds later | Resume after waiting until the size is the same twice in a row, and compare sizes at the end |
| Renaming to an existing name | The basic command refuses, `posix-rename@openssh.com` overwrites | **Overwrites without asking** | We check whether it exists before renaming |
| Two commands on one connection | Open several channels | Refused, and **even the connection closes** | FTP splits the listing and transfer connections and lines commands up per connection |
| Stopping a transfer | Only the stream stops | The connection must be closed | FTP opens a new transfer connection every time it stops |
| Modification time | In seconds | Not in the list (text in minutes). Obtained with `MDTM` | The comparison before saving uses `MDTM` and size. On servers without `MDTM`, the content is read again and compared before saving |
| Self-signed certificate | Not applicable | Refused by default | Shows the fingerprint and accepts it like a host key. There is no setting that turns the check off |
| Deleting a folder that is not empty | Refused | Not measured | Delete from the inside, and count first |
| Uploading and downloading 1GB | Streams 3.1 seconds, 3.3 seconds. Memory grew by about 100MB and stayed within 180MB | Not measured (only 200MB moved) | Move with streams. Never keep a whole file in memory |
| Listing a folder of 20,000 | 0.1 seconds | Not measured | The screen draws only visible rows |

Speed over a real network, Windows and real FTP servers (vsftpd, IIS) could not be checked.

## 2. How it was decided to work

- **One connection is shared.** SFTP opens one more channel on the connection held by `SshLinks`. If a terminal is open, the password is not asked again. The number of users shared with terminals (`users`) is counted, and the connection is cut only when file tabs and transfers have all ended.
- **Formats are hidden.** `packages/connections` has `RemoteFiles` (list, info, read, write, rename, delete, new folder, permissions), and SFTP and FTP give the same shape. What cannot be done is told through `can`, and the screen disables the button.
- **Saving is done by swapping.**
  1. If it is a link, find the place of the real file first. Otherwise the link would turn into an ordinary file.
  2. See by hash whether the content is the same as when it was opened. If it differs, do not save and show both contents. SFTP modification times are in seconds, so a change to the same size within the same second could be missed; size and time are therefore not used.
  3. Write a temporary file in the same folder, match the permissions and swap it with `posix-rename`.
  4. On servers without this feature, for files with another owner and where there is no permission to write in the folder, write in place. If it is cut off while writing the file may be truncated, so tell the user before saving and keep the original content on screen.
- **The server does the transfers.** They continue when the screen is closed and stop when Pitter quits. After starting again they show as `Paused` and a person resumes them. They do not restart by themselves.
- **Uploads use a temporary name.** When everything is uploaded and the size is right, it changes to its own name. This keeps other programs from reading a partly uploaded file.
- **Overwriting is asked in advance.** When moving a folder, overlapping names are counted before starting and asked about at once (overwrite all, skip, rename, one by one). If a file and a folder have the same name, it does not overwrite.
- **Deleting shows the target.** For a folder, the number and size of the files inside are counted before asking. For a link, only the link is deleted and not followed. On a production connection the folder name must be typed to delete.
- **When moving folders, links are skipped and their number is told.** Following them could loop forever or move files outside the folder.

## 3. The lock on the phone

The left pane shows the computer's folders, so opening it on the phone would let a merely registered phone read every file on the Mac. What the phone sees now is only files inside worktrees.

- Choosing a folder of the computer on the phone requires releasing the admin lock.
- File tabs and transfers of production connections also show only on devices that released the lock, as with C1 terminals.
- Uploading a file of the phone directly and downloading directly to the phone work without the lock (except production connections). The current `HeldFiles` keeps files in memory with a limit of 50MB per file, so it is not used, and data streams to the server as it is received.

## 4. Tasks

### Task 1: Formats
- [x] `packages/protocol`: formats for remote entries, transfers, overlap questions and failure reasons. The connection kind `ftp` (encryption: none, explicit TLS, implicit TLS) is added in task 7.

### Task 2: SFTP
- [x] `packages/connections`: `RemoteFiles` and the SFTP implementation. Opening an SFTP channel in `SshLink`.
- [x] Add SFTP to the test sshd. macOS and Linux use the system's `sftp-server`, and Windows CI shows a temporary folder with the server feature of `ssh2`.
- [x] Tests: Korean names, names with quotes, links, permissions, saving by swapping, servers without the extension, cutting off midway.

### Task 3: Transfer queue
- [x] `packages/server/src/connections/transfers.ts`: add, pause, resume, cancel, progress. Two run at a time per connection.
- [x] Overlap checks and temporary names. Cancelling deletes the partly uploaded temporary file, and pausing keeps it.
- [x] Before resuming, see whether the size has stopped and whether the size and modification time of the original are unchanged. If they changed, ask whether to start over.
- [x] Tests: cutting 200MB midway and resuming, refusing to resume when the original changed, `Paused` after a server restart.

### Task 4: Routes and lock
- [x] `/api/v1/connections/:id/files` (list, new folder, name, permissions, delete, read, save) and `/api/v1/transfers`.
- [x] Folder list of this computer. On the phone only after releasing the admin lock.
- [x] Uploads and downloads that stream the phone's files directly.
- [x] Tests: transfers do not show on a phone that has not released the lock, production connections, no secrets or paths of the computer in error texts.

### Task 5: Computer screen
- [x] `Open files` in a connection opens a two-pane tab. Drag and drop, selecting several, moving with the keyboard.
- [x] Transfer list (progress, pause, resume, reason of failure) and overlap window.
- [x] Open and save remote files with the existing editor. If they changed, show the comparison screen.
- [x] Screen tests at widths 820 and 1440.

### Task 6: Phone screen
- [x] Connections > `Files`: list, upload (photos, files), download and pass to another app, new folder, name, delete.
- [x] Editing text files uses the existing edit screen. The transfer list can be viewed, paused and resumed.
- [x] Check in the iOS simulator and the Android emulator.

### Task 7: FTP and FTPS
- [ ] A test that connections made by the previous version are still read after adding the connection kind.
- [ ] Provide `RemoteFiles` with `basic-ftp`. Split the listing and transfer connections.
- [ ] When creating a connection FTPS is selected first, and choosing FTP without encryption tells that the password is visible as is.
- [ ] A certificate seen for the first time is accepted after showing its fingerprint, and it stops if it changes. Checked before authentication starts.
- [ ] Move the table of section 1 into tests with a test FTP server. `ftp-srv` is used only in tests, so it goes in `devDependencies`.

### Task 8: Check
- [x] `pnpm check`; measure the memory of the whole app before opening a file tab, after opening and after closing.
- [ ] Windows CI. In the installed app, upload and download a folder, and edit and save a remote configuration file. On a production server only read.

Tasks 1–6 (SFTP) are shipped once and tried, and task 7 (FTP) follows.

## 5. For the user to decide when settling the plan

| Question | Recommendation | Reason |
| --- | --- | --- |
| Whether the left pane also has folders of other devices | Only this computer in C2 | The decision (design section 2) is "folders of a Pitter device". Reading and writing on other devices through the orca connection now covers only files inside worktrees, so arbitrary folders of other devices need a new path |
| Whether to include FTP without encryption | Include it with a warning | It is in the design. If no server in use needs it, keeping only FTPS is simpler |
