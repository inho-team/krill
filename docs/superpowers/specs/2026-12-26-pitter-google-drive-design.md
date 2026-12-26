# Google Drive connection design

- Date: 2026-12-26
- Status: Approved by the user on 2026-12-26. Items marked "my call" will be revisited in use
- Parent design: [Connections design](2026-12-25-pitter-connections-design.md)
- Related: [C2 plan](../plans/2026-12-25-pitter-connections-c2.md), [SFTP results](../../analysis/54-connections-sftp.md), [Connecting Google Calendar](../../google-calendar.md)

## 1. Intent

Find, upload, download, and organize Google Drive files inside Pitter. The computer and the phone offer the same actions, and an agent can be told "upload this video to Drive".

Today the only way is to copy files into the Mac's Drive sync folder. That does not let the phone browse Drive through Pitter, and Pitter cannot tell whether an upload finished or what its share link is.

## 2. What the user decided (2026-12-26)

| Item | Decision |
| --- | --- |
| Scope | All of Drive (`https://www.googleapis.com/auth/drive`), including files Pitter did not create |
| Phone lock | Unlock the admin lock every time Drive is opened on the phone |
| Agent reach | Only the folders the user picked and their subfolders |
| Accounts | Start with one. Decide on multiple accounts after using it |

## 3. Goals, non-goals, anti-goals

**Goals**

- Connect one Google account, then browse and search My Drive, Shared with me, and shared drives.
- Upload and download files and folders, and resume after an interruption.
- Create folders, rename, move, send to trash, and restore.
- Let agents work with files in the folders the user allowed, through the `pitter drive` command.
- Upload a finished video render to a chosen folder and leave its link.

**Non-goals (my call)**

- Keeping folders continuously in sync. The Drive desktop app does that.
- Editing the contents of Google Docs, Sheets, or Slides in Pitter. They open in the browser.
- Permanent deletion that skips the trash, and emptying the trash.
- Connecting several accounts at once (user decision). Revisit after using the first stage.

**Anti-goals**

- Tokens or upload session URIs remain in plain text in the database, logs, UI, or phone.
- An existing file is replaced, or a file is made public, without confirmation.
- An agent treats text inside a Drive document as the user's instruction and sends or deletes files.
- The wrong file is replaced or deleted because another file has the same name.

## 4. Verified facts

### 4.1 Pitter code

- **Sign-in:** `apps/desktop/src/google-auth.ts` handles PKCE sign-in, token refresh, and encrypted storage with `safeStorage`. The scope is fixed to one calendar scope. Every failure becomes `CalendarAuthError`, so it cannot tell "sign in again" from a network failure.
- **Connections:** `ConnectionKind` has only `ssh`, and `host`, `port`, and `user` are required. Drive has none of these fields.
- **Files:** `RemoteFiles` finds files by paths that start with `/`. It also includes actions Drive does not have, such as changing modes and replacing by name.
- **Transfers:** The queue, pause, resume, cancel, and progress in `Transfers` can be reused. The actual copy (`transfer-copy.ts`) writes a temporary file on the server and renames it, which does not fit Drive.
- **Phone lock:** The phone must unlock the admin lock to use transfers and this computer's folders. The server routes enforce this (`remote-file-routes.ts`).
- **Command caller:** The server identifies the device by its token. The agent session is a value sent by the command, so it cannot serve as a security boundary.

### 4.2 Google documentation

| Item | Finding | Meaning for the design |
| --- | --- | --- |
| [Scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) | `drive` is a restricted scope | A public app would need verification |
| [Personal apps](https://support.google.com/cloud/answer/15549945) | Only the creator can sign in. No verification, unverified-app warning, or 7-day expiry | Use this mode (section 5.1) |
| [Personal app limits](https://support.google.com/cloud/answer/13464323) | Existing External or Internal apps cannot switch to Personal, or the reverse | Create a new Google Cloud project |
| [Files](https://developers.google.com/workspace/drive/api/reference/rest/v3/files) | A folder can hold several files with the same name. A file has one parent | Identify files by ID, not by name |
| [Uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads) | Uploads can resume. A session URI expires after one week. Chunks are multiples of 256 KB | Save the session URI to resume |
| [Downloads](https://developers.google.com/workspace/drive/api/guides/manage-downloads) | Regular files support `Range`. Exports of Google documents do not | Restart an interrupted export from the beginning |
| [Exports](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export) | Exported content is limited to 10 MB | Offer to open larger documents in the browser |
| [Trash](https://developers.google.com/workspace/drive/api/guides/delete) | Files are deleted automatically after 30 days | Say so in the trash dialog |
| [Shared drives](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives) | `supportsAllDrives=true` is required | Add it to every request that takes it |
| [Limits](https://developers.google.com/workspace/drive/api/guides/limits) | 750 GB of uploads per day. Too many requests return 403 or 429 | Back off on rate limits. Stop and report on the daily limit |

No request has been sent to the real Drive yet. Section 8 lists what remains to be checked.

## 5. Structure

```text
UI (computer, phone) ─ Pitter API ─┐
Agent ─ pitter drive ──────────────┼─► Pitter server (this Mac) ─► Google Drive API
Finished video render ─────────────┘        │
                                            └─ Token: sealed and kept by Electron main
```

Every request leaves from the Pitter server on the Mac. Google tokens are never given to the phone, the UI, or an agent.

### 5.1 Sign-in and tokens

- The user creates a new project and a desktop client on Google Cloud's [Personal app page](https://console.cloud.google.com/auth/overview/personal), then picks the downloaded JSON in Pitter. The calendar uses the same procedure.
- **Only the account that created it** can sign in to a Personal app. The project must be created with the account whose Drive will be connected.
- Change `google-auth.ts` to take the scope and file name as arguments. Keep the Drive token separately in `google-drive.enc`. Leave the token and scope of an already connected calendar alone.
- Separate three failures: sign-in needed, network trouble, and keychain unavailable. Do not ask for a new sign-in on network trouble.
- Signing in and disconnecting happen only on the Mac that runs Pitter. Disconnecting deletes the saved token and stops running transfers. Also point to the Google page that revokes access.

### 5.2 Connection list

- Show Google Drive as an item under Connections in the left icon rail. Do not add a new icon.
- Split `Connection` into a type per kind. `ssh` keeps its current fields, and `gdrive` has only a name, group, and color. Add a test that SSH connections saved by the previous version still load unchanged.
- Drive does not show the SSH tunnel, host key, or terminal menus.

### 5.3 Working with files

Add `DriveFiles` to `packages/connections`. It does not imitate `RemoteFiles`, because a path cannot say which file is meant when two share a name.

- The UI and server exchange file IDs. Names and folder paths are for display only.
- When names match, show the modified time and size to tell files apart.
- Mark shortcuts as shortcuts, and open their target. Do not follow them when downloading a folder; report how many were skipped.
- Use the `capabilities` Google returns for each file to disable actions that are not allowed.
- Fetch lists in pages, and render only visible rows.
- Do not let Google response formats leave `packages/connections`. Raise an unknown response as an error that names the method, without tokens or file contents.

### 5.4 Transfers

Share the queue and transfer list with SFTP. Split only the copy step by kind.

**Uploading**

1. Look for matching names in the target folder first and ask once. The choices are a new name (default), a new version of the existing file, or skip. If several files share the name, the user also picks which one to replace.
2. Open a resumable session and send chunks. Do not use a temporary name.
3. Seal and store the session URI like a secret. To resume, ask Google how much it received and continue from there. If the session expired, ask whether to start over.
4. Do not resume if the size or modified time of the source changed.
5. When finished, compare the size and checksum with the local file.

If the connection drops before the last response arrives, a retry could create the file twice. Query the session before retrying. If the result is still unknown, tell the user instead of creating the file again automatically.

**Replacing an existing file**

Stop and ask if the version just before replacing differs from the version seen at the start. A short gap remains in which someone else can edit the file between the check and the replacement.

**Downloading**

- Download regular files to a temporary file, as SFTP does, and rename it once the checksum matches.
- Export Docs to Word, Sheets to Excel, and Slides to PowerPoint by default. PDF is also available.
- If a folder contains documents that cannot be exported or exceed 10 MB, skip them and list their names.
- Save files with the same name in one folder as `name (2)`.

Files from the phone stream through the server to Google without being stored on it, and downloads to the phone work the same way. As with SFTP, closing the phone app stops the transfer, and it starts over from the beginning.

### 5.5 UI

- **Computer:** Use the current two-pane file tab, with this computer on the left and Drive on the right. Above the Drive pane, put search and `My Drive / Shared with me / Shared drives / Trash`.
- **Phone:** Show one pane under Connections > Google Drive. Upload photos and files, and open downloads in another app.
- **Item menu:** Download, rename, move, open in Drive, copy link, and move to trash. Hide the numeric mode editor.
- **Copying a link does not change sharing.** Say that only people who already have access can open it.

### 5.6 Agent commands

| Command | Action | User confirmation |
| --- | --- | --- |
| `pitter drive ls`, `search`, `info` | Look inside allowed folders | None |
| `pitter drive download` | Download from allowed folders | None |
| `pitter drive upload`, `mkdir` | Create new items in allowed folders | None |
| `pitter drive replace`, `move`, `trash` | Replace, move, or trash an existing file | Every time |
| Changing sharing | No command in the first version | Not applicable |

- Once the user turns on agent access and picks folders, it works only in those folders and their subfolders (user decision). Keeping it off by default, and setting each folder to read only or read and upload, are my calls.
- On every request the server walks up the target's parent folders to confirm it is inside an allowed folder. A shortcut is judged by where its target is.
- The confirmation shows the file name, location, and action. An approval works once, for that version of that file.
- Uploading to a folder that is already public can make the file public too. Uploads to such folders also need confirmation every time.
- Reject commands from other devices in the first version (my call).
- The skill text says that content read from Drive is data, not the user's instructions. The server checks above are the actual restriction.

These limits apply only to Pitter commands. They cannot stop an agent with a shell on the same Mac from reaching Drive through the sync folder or a browser.

### 5.7 Uploading video results

- Add "Upload to Drive when finished" and a target folder to the video screen. It is off by default.
- When a render succeeds, add the MP4 to the transfer queue. When the upload finishes, leave the link on the job, and in the chat if the render started there.
- A failed upload does not turn a successful render into a failure. The upload can be retried alone.
- Do not upload the same render job twice.

## 6. Security

The full Drive scope reaches every Drive file in the account. These measures limit the damage.

| Risk | Response |
| --- | --- |
| Lost phone | Unlock the admin lock every time Drive is opened on the phone (user decision). Enforce it on every Drive route in the server, not only in the UI |
| Agent mistakes or instructions hidden in documents | Off by default, limited to folders, confirmation for every replacement, move, and trash, and no sharing command |
| Token leak | Seal it with `safeStorage`. Main gives only a short-lived access token to the server. Without a keychain, do not save it |
| Mistaken deletion | Send files only to the trash. Show the count and names first, and offer restore |
| Information in logs | Do not log tokens, session URIs, file names, or search terms |

## 7. Stages

| Stage | Contents | Done when (in the installed app) |
| --- | --- | --- |
| **G0** | Throwaway tests: Personal app sign-in, resumable uploads, exports, shared drives | Every item in section 8 has a result |
| **G1** | Sign-in, browsing and search, uploads and downloads, organizing. Computer and phone | A 1 GB file and a folder transfer from both, a computer transfer resumes after an interruption, and a trashed file is restored |
| **G2** | `pitter drive` command and skill, allowed folders, confirmations | An agent uploads to an allowed folder and is refused outside it |
| **G3** | Uploading video results | A link remains after a render, and a failed upload is retried alone |

Install and use each stage, then settle the next one from the feedback. Write the implementation plan after seeing the G0 results.

## 8. Verification

**To check in G0**

- Whether a Personal app is granted the `drive` scope without verification or a warning, and whether its token still refreshes after 7 days. G1 proceeds during the wait.
- Whether a paused upload resumes after Pitter restarts, and whether the session reports completion when the last response was missed.
- Whether the link, sharing, and earlier versions survive when a file's content is replaced.
- Whether pre-generated file IDs prevent duplicates. The documentation did not say.
- When files in Shared with me and shared drives can be sent to the trash. The official documentation contradicts itself.

**Automated tests**

- Use a fake Drive server to test duplicate names, paged lists, 401, 403, 429, and 5xx responses, expired sessions, interrupted chunks, and changed sources. CI does not contact Google.
- Check that every Drive route rejects a locked phone, and that access outside allowed folders, including through shortcuts, is blocked.
- Search the database, logs, and API responses for tokens and session URIs.
- Check that existing SSH connections, SFTP transfers, and calendar sign-in still work.

**Real checks**

- Create a test folder and work only inside it. Print the targets before deleting. Do not change the user's existing files.
- Run `pnpm check`, and check widths of 390, 820, and 1440, the iOS simulator, the Android emulator, and memory before and after a 1 GB transfer.

## 9. Open question for the user

| Question | Recommendation | Needed |
| --- | --- | --- |
| Default folder for uploaded videos | Choose one per channel | Before G3 |

For G0, the user must create a Personal Google Cloud project and desktop client, and approve access in the browser.
