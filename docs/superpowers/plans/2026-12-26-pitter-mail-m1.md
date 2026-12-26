# Pitter mail M1 (Gmail and Naver together) implementation plan

**Goal:** On the Mac, see several Gmail and Naver accounts in one list, open texts and attachments, and search. The original mailboxes never change.

**Spec:** [mail design](../specs/2026-12-26-pitter-mail-design.md)

**Branches:** everything on `feat/mail-server`. The user chose one pull request that includes the screen (2026-12-26).

**Not in M1:** Outlook, the phone app and alerts (M2), AI, tickets and events (M3), and anything that changes a mailbox.

**Order (user, 2026-12-26):** tasks 2–5 go ahead against the fake server. The check with real accounts in task 1 stays open and must pass before M1 is called done.

## Before starting the screen

- [x] The change to the icon rail (#263) is merged. It moved work views into tabs, so mail became one of them.
- [ ] When merging tasks 2–5, give the `pitter.db` step the next free number. It is 9 on this branch.

## Task 1: Check the library and the real services

Library and frame, against a fake server:

- [x] `imapflow` 2.15.2 connects from Node 26.13.1 and Electron 45.8.2, also when bundled.
- [x] It sends `EXAMINE` and `BODY.PEEK`, never `SELECT`. With `logger: false` it prints nothing, and a failed sign-in does not contain the password. An unknown certificate is refused.
- [x] Texts and attachments are fetched part by part, so no library for parsing whole messages is needed. `mailparser` is ruled out because it depends on `nodemailer`, which sends mail.
- [x] By default it tells the service the operating system and its version. Task 3 replaces that.
- [x] Memory (RSS): about 21 MB to load, 4 MB for the first connection, 5 MB for five.
- [x] `sanitize-html` stopped all hostile samples. A 1.9 MB text took 0.47 s, so cleaning runs in a thread.
- [x] In a `sandbox="allow-popups"` frame without scripts, a click on a `pitter-mail:` link reaches `setWindowOpenHandler`. Without that permission it does not. Clicks do not reach the frame in a hidden window, so automated checks need a shown one.

Real accounts, together with the user:

- [ ] The user creates app passwords for Gmail and Naver and types them into the hidden prompt of the check script. They are never taken from chat, arguments, environment variables or files.
- [ ] Both services: connect, list 90 days, open texts, search in Korean, `IDLE`, several connections at once.
- [ ] Unread marks are the same before and after.
- [ ] Record only pass or fail, counts, times and memory in section 4 of the design.

## Task 2: Types and storage

- [x] `packages/protocol/src/mail.ts`. Only `gmail` and `naver` are accepted, and the server address is fixed per service.
- [x] `SecretBox` moved to `packages/server/src/shared`, because the `mail` folder may not use `connections`.
- [x] Step 9 of `pitter.db` adds `mail_accounts` and `mail_secrets`.
- [x] `accounts.ts`: the same address of a service is refused twice. Without a keychain the password stays in memory, and the account says `temporary`.
- [x] `mail-db.ts`: mode `0600`, `secure_delete`, made again when it is broken.
- [x] `pitter.db` uses `secure_delete` too. Saving and deleting usual rows took the same time as before (median 0.2 ms), and saving a value of 200 KB took 0.9 instead of 0.4 ms.
- [x] No file or answer contains the test password. Removing an account leaves no trace of it in either file, also while the app keeps running.

## Task 3: Reading IMAP (`packages/mail`)

- [x] `test/fake-imap.ts` records every command and flags all but the reading ones. Its certificate is made in memory, so no key is in the repository.
- [x] `MailReader` offers `list`, `rows`, `open`, `attachment`, `search`, `watch`, `onLost` and `close`, and nothing else. A mailbox that is not reported as read-only is refused.
- [x] TLS only, with no option to skip the certificate check.
- [x] Failures: `auth`, `dns`, `timeout`, `lost`, `tls`, `protocol`. A busy service is `lost`, not `auth`.
- [x] `clean-html.ts` in a thread that is stopped after 5 s. Inline images up to 10 MB per message, texts up to 2 MB (my call).
- [x] UTF-8, EUC-KR and CP949 subjects, texts and names, broken headers, and 27 hostile samples.

## Task 4: Sync

- [x] One connection per account. The newest messages come first and show before the rest is read.
- [x] New, removed and changed messages, a changed `UIDVALIDITY`, and rows older than 90 days.
- [x] Retries after 5 s up to 5 min. A refused password is not retried, not even after sleep.
- [x] One failing account does not affect another. Late answers do not bring back a removed account.
- [x] After sleep, `powerMonitor` makes every account connect anew.

## Task 5: API and start

- [x] The requests of section 6.3. Accounts and new passwords are checked with the service before they are saved.
- [x] The list continues by position, so new mail neither repeats nor skips a row.
- [x] A search waits 15 s per account and names the ones that failed. Up to 200 characters and 100 results per account (my call).
- [x] Attachments are streamed as `application/octet-stream` with a cleaned name.
- [x] After a canceled download the same connection answers the next command and no more pieces are asked for. When the connection drops, the download ends with an error and not as a complete file.
- [x] Up to 20 opened texts and 20 MB in memory (my call).
- [x] `mail.changed` over WebSocket carries no content.
- [x] Without accounts, neither `packages/mail` nor `mail.db` is opened.
- [x] **Desktop window only.** For a paired phone every mail request is 404 and `mail.changed` is not sent.
- [x] `build.mjs` bundles the cleaning thread and collects the licenses of both parts.

**Measured (2026-12-26)** in Electron's main process against the fake server, on a Mac under heavy load from other work:

| What | Result |
| --- | --- |
| 5 accounts, 10,000 messages | first page after 3.7 s, all read after 6.3 s |
| One page of the list | 0.13 ms |
| Longest pause of the main process | 32 ms, so `mail.db` stays in the main process |
| Opening a 0.5 MB text | 156 ms |
| 25 MB attachment | memory grew by 48 MB while downloading, with pauses of 2 ms |

The fake server ran in the same process, so the memory figure is an upper bound.

## Task 6: Screen

- [x] `mail` is a work view (`ViewName`), opened as a tab from the + menu and quick move. Everything else is in `apps/web/src/mail/`.
- [x] `MailPane.tsx`: accounts, joined list, message, with three layouts by the width of the tab. Only visible rows are drawn. A list that is read again keeps its length.
- [x] `AccountDialog.tsx`: choose a service, prepare, enter, check. It says that an app password is not limited to reading and that Pitter enforces it. After a failure only the password field is emptied. Label, color and app password can be changed, and an account can be removed.
- [x] `MailFrame.tsx` and `document.ts`: `sandbox="allow-popups"` and the CSP `default-src 'none'; style-src 'unsafe-inline'; img-src data:`. The height cannot be measured, so the frame fills the space and scrolls inside.
- [x] "Show images" adds `https:` to `img-src` for that message only.
- [x] `main.ts` passes `pitter-mail:` links to the screen, which shows the real address and asks before opening it. Mail addresses can only be copied.
- [x] The states of section 7, and the one-time note about unread marks. "No mail" is only said when every shown account has been read.
- [x] Keyboard: arrows, Home, End, Enter and Esc with a visible focus. Esc does not work while the focus is inside the message frame, because no script runs there. The back button does.
- [x] Both languages, and a mock API that uses `example.com` and `example.org` only.

## Task 7: Screen tests

- [x] `apps/web/test/mail.test.tsx`: adding an account, a failing account, and a late text that must not replace a newer choice.
- [x] `apps/web/e2e/mail-mock.spec.ts`: windows of 1440 and 820 and a tab of 600, light and dark skins, long subjects and wide tables.
- [x] `apps/web/e2e/mail-attack.spec.ts`: the frame gets hostile HTML that was not cleaned. It runs nothing and sends no request. After "Show images" only image requests over https go out.
- [x] `apps/desktop/test/mail-ui.test.ts`: in the real app, a link is shown first and opened only after a confirmation.

## Task 8: Verification and documents

- [ ] `pnpm check`, and CI on `main` after merging, including Windows.
- [ ] Task 1 with real accounts.
- [ ] With the user's approval, an installed build in which the user connects Gmail and Naver and reads, downloads and searches.
- [ ] The accounts come back after sleep and after a network loss.
- [ ] No password in logs, databases or answers, and no address or subject in logs.
- [ ] Results in `docs/analysis/` and the [ledger](2026-12-24-pitter-remaining-work.md).
