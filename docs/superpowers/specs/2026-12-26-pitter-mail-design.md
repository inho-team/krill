# Mail (Gmail, Naver and Outlook in one place) design

- Date: 2026-12-26
- Status: approved by the user on 2026-12-26. Items marked "my call" are reviewed again after real use
- Implementation plan: [M1](../plans/2026-12-26-pitter-mail-m1.md)
- Parent design: [krill design](2026-12-18-krill-design.md)
- Related: [connections design](2026-12-25-pitter-connections-design.md), [mobile app design](2026-12-23-pitter-mobile-app-design.md), [Google Calendar connection](../../google-calendar.md)

## 1. Intent

Show the mail of several services and accounts on one Pitter screen. After that, turn messages into tickets and events and let the assistant summarize them. That second step is what an ordinary mail app does not do.

## 2. Decided by the user (2026-12-26)

| Item | Decision |
| --- | --- |
| Services | Gmail, Naver, Outlook and others |
| Screen | One mail screen that shows several accounts together |
| Scope | Read-only |
| Outlook accounts | Both personal and work accounts |
| List kept | The last 90 days. Older mail is found by searching |

## 3. Goals, non-goals and anti-goals

**Goals**

- One list by time across accounts of different services, or a single account.
- Open texts and attachments, and search all accounts at once.
- When one account fails, the others stay visible.
- The same mail in the phone app.

**Non-goals**

- Sending, replying, forwarding and drafts.
- Anything that changes a mailbox: deleting, moving, archiving, labels, stars and read marks.
- Backing up whole mailboxes.
- POP3.

**Anti-goals**

- Opening a message in Pitter changes its read mark in the original mailbox.
- A password, token, address, subject or text ends up in a log or an error message.
- Merely opening a message loads a remote image and tells the sender.
- An agent takes instructions written in a message for the user's instructions.
- A failed connection looks like "no new mail".

## 4. Verified facts

**Pitter code**

- Google sign-in exists for the calendar only: one account and the scope `calendar.events.owned` (`apps/desktop/src/google-auth.ts`). It cannot serve several mail accounts as it is.
- Connections already keep locked secrets for many entries in `pitter.db` (`packages/server/src/connections/connections-store.ts`).
- The knowledge index lives in its own file with mode `0600` and `secure_delete` (`packages/server/src/knowledge/index-db.ts`).
- Chat visuals run in a `sandbox` iframe that allows scripts (`apps/web/src/agent/VisualFrame.tsx`). Mail needs no scripts, so it does not reuse that frame.

**Mail services**

| Service | Finding | Source |
| --- | --- | --- |
| Gmail | App passwords need 2-Step Verification. Google prefers its own sign-in | [Google help](https://support.google.com/accounts/answer/185833) |
| Gmail OAuth | While an app is in testing, consent and refresh tokens expire after 7 days | [Google Cloud help](https://support.google.com/cloud/answer/10311615) |
| Outlook | Microsoft is removing password sign-in from Outlook.com. The OAuth scope for IMAP is `IMAP.AccessAsUser.All`, for Microsoft 365 and Outlook.com | [Basic authentication](https://support.microsoft.com/en-us/office/f4202ebf-89c6-4a8a-bec3-3d60cf7deaef), [OAuth](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth) |
| Naver | `imap.naver.com:993` over TLS, reportedly with 2-step verification and an application password | [Blog post](https://jab-guyver.co.kr/1656). No official page was found |

**Library.** `imapflow` (MIT) connects from Electron, opens mailboxes read-only and decodes CP949 mail. This was checked against a fake IMAP server. The figures are in task 1 of the [M1 plan](../plans/2026-12-26-pitter-mail-m1.md).

**Not verified.** No real account has been connected yet. Whether Gmail and Naver accept app passwords here, support `IDLE` and Korean search, and how many connections they allow is still open. If one of these fails, the affected part is decided again.

## 5. How accounts connect

Gmail and Naver use IMAP with an app password, Outlook uses IMAP with Microsoft sign-in (my call). All three share the IMAP code and differ only in how they sign in.

| Rejected | Reason |
| --- | --- |
| Gmail API with OAuth | A testing app must be connected again every 7 days. A [personal-use app](https://support.google.com/cloud/answer/15549945) does not expire but only admits the account that made it, so each account would need its own project. Reconsider it when an account cannot use app passwords |
| Microsoft Graph for Outlook | It can grant reading only, but listing, searching and noticing new mail would have to be written a second time. M2 switches to it if IMAP turns out to be blocked |
| Reading webmail in the built-in browser | Breaks when a page changes and cannot join accounts into one list |

### 5.1 Personal and work accounts of Outlook

- One Microsoft app registration accepts personal accounts and accounts of any organization, and signs in through the `common` address. The user does not choose a kind.
- An organization can require an administrator to approve the app, or can turn IMAP off. A failed sign-in, a missing approval and blocked IMAP are told apart, and nothing is saved.
- The first task of M2 connects one account of each kind. If only one kind works, the user decides before anything ships.

### 5.2 How reading only is enforced

Neither an app password nor `IMAP.AccessAsUser.All` is limited to reading. **Pitter's code enforces it, not the service.** The dialog for adding an account says so.

- The mailbox is opened with `EXAMINE` only, and texts are fetched with `BODY.PEEK`, which leaves no read mark.
- `packages/mail` exports functions for listing, opening, downloading and searching only. It never hands out the IMAP connection.
- There is no SMTP code and no dependency for sending.
- The test server records every command. A test fails on any command outside a short list of reading commands.

Bold rows show the unread mark of the original mailbox. Opening a message in Pitter does not change it, and the screen says so once.

## 6. Structure

```text
Mac window, phone app ─ Pitter API ─► Pitter server (Mac)
                                        ├─ pitter.db: accounts, locked secrets
                                        ├─ mail.db: cached list, no texts
                                        └─ packages/mail ─ IMAP over TLS ─► Gmail, Naver, Outlook
```

| Place | Role |
| --- | --- |
| `packages/mail` | IMAP access, texts, attachments, search, cleaning HTML. IMAP shapes stay inside |
| `packages/protocol/src/mail.ts` | Types shared by server and screens |
| `packages/server/src/mail/` | Accounts, sync, cached list, API |
| `apps/desktop/src/microsoft-auth.ts` | Outlook sign-in (M2) |
| `apps/web/src/mail/` | Mail screen |

Only the server on the Mac talks to mail services. Phones never connect to them and never receive secrets. No new mail arrives while the Mac sleeps, as with every other feature.

### 6.1 Storage

- **Accounts:** `mail_accounts` holds id, service, address, label and color. The AI permission is added in M3.
- **Secrets:** `mail_secrets` holds the app password or refresh token locked with `safeStorage`. A saved value is never sent to a screen. Without a keychain it stays in memory only.
- **List:** `mail.db` holds sender, subject, time, unread mark and attachment mark of the inbox for the last 90 days. It can be fetched again, so it is separate from `pitter.db`. Its mode is `0600`, with `secure_delete` on.
- **Texts and attachments:** never written to disk. An opened text stays in a bounded memory cache. An attachment becomes a file only when the user saves it.
- **Removal:** removing an account removes its secret, list and cached texts. The app password itself must be revoked at the service, so the screen links there.

Subjects and senders in `mail.db` are not encrypted. Programs running as the same Mac user can read them. Both databases use `secure_delete`, and removing an account also empties the write-ahead log of `mail.db`, so nothing of it stays in either file while the app runs. `pitter.db` has no such log. Backups and the free space of the disk are not covered.

### 6.2 Sync

- One connection per account listens to the inbox with `IDLE`. Every 5 minutes the list is compared in any case, because not every service reports changed unread marks (my call).
- A message is identified by account, `UIDVALIDITY` and UID. When `UIDVALIDITY` changes, the cached list of that account is dropped and read again.
- A dropped connection is retried with growing pauses. **A refused password is not retried**, because repeating it can lock the account. The account waits for the user instead.
- Messages that left the inbox leave the list at the next comparison.
- An unknown answer becomes an error that names the command, never the content or address.

### 6.3 API

Everything is under `/api/v1/mail` with `Cache-Control: no-store`.

| Request | Does |
| --- | --- |
| `GET /accounts` | Accounts and their state |
| `POST /accounts`, `PATCH` and `DELETE /accounts/:id` | Change Pitter's account settings |
| `GET /messages?account=&before=` | The joined list, 50 at a time |
| `GET /messages/:id?images=1` | Cleaned text and attachment list. `images` admits remote images |
| `GET /messages/:id/attachments/:part` | Download an attachment |
| `GET /search?q=&account=` | Joined results of the services' own searches |

The list carries the state of every account, and a search names the accounts that failed.

## 7. Screen

- **Mail** is a work view that opens as a tab, from the + menu and quick move, like the calendar. The icon rail was cut down to six items (#263), so it gets no button there. The screen uses skin tokens only.
- The side column lists "All inboxes", the accounts with their state, and "Add account". The main area shows the list and the message.
- Each row shows the label of its account next to the color. Color is never the only sign.
- The layout follows the width of the tab, not of the window. Up to 860 px the accounts move above the list, and up to 640 px the message takes the place of the list. The phone app goes from the list to the message.
- States: no account, first read, no mail, some accounts failed, reconnect needed, offline with the time of the last read.
- Adding an account: choose a service, read how to prepare, enter address and app password, check. It is saved only after the check succeeds.
- On a phone, adding or removing an account requires the admin lock. Outlook sign-in returns to a local address of the Mac, so it works on the Mac only.

## 8. Safety

### 8.1 Texts

Mail HTML is untrusted. All of these layers apply.

1. The server keeps only allowed tags, attributes and styles, in a separate thread with a time limit.
2. The screen uses a `sandbox` iframe without scripts and without the same origin. The phone's WebView has scripts off.
3. The CSP of the frame starts from `default-src 'none'` and opens inline styles and `data:` images.
4. Remote images are left out until the user asks, for that message only, and then load over https.
5. Links are limited to `https`, `http` and `mailto`. They are rewritten to `pitter-mail:`, which the app catches, shows with the real address and opens after a confirmation.

Attachments never open by themselves. Paths, control characters and direction marks are removed from their names.

### 8.2 AI

- "Send to AI" is off by default and set per account. Turning it on says that mail goes to an external AI service. For work accounts it asks the user to check company rules first.
- Until M3 neither the `pitter` command nor bot tools can reach mail. `scripts/cli-parity.json` lists the mail requests as the user's own.
- Mail is passed as material, not as instructions. That mark alone does not stop hidden instructions, so **a run that summarizes mail gets no file, terminal, browser or messaging tools.**
- Tickets and events made from a summary are drafts that the user saves.

### 8.3 Alerts

Alerts for new mail are off by default and set per account. Phone alerts pass through Apple and Google, so by default they carry only the account label and a count. Sender and subject are a separate choice (my call).

## 9. Stages

| Stage | Contents | Done when (installed app) |
| --- | --- | --- |
| **M1** | Gmail and Naver, several accounts, joined list, texts, attachments, search, Mac window | Accounts of both services are listed and searched together, and opening a message leaves it unread |
| **M2** | Outlook sign-in, phone app, new mail alerts | All three services, including personal and work Outlook accounts, share one list, and the phone opens texts |
| **M3** | Tickets and events from mail, assistant summary | A ticket links back to its message, and mail of accounts with AI off is not in a summary |

Each stage is installed and used before the next plan is settled. Replying, archiving and deleting are not part of this design.

## 10. Verification

- **Counterpart:** automated tests use only a fake IMAP server inside the test and invented mail. Real accounts are checked by the user, and no content or screenshot is kept.
- **Reading only:** the command check of 5.2, and the same unread marks before and after in a real account.
- **Secrets:** search `pitter.db`, `mail.db`, logs and API answers for the test password.
- **Texts:** scripts, event attributes, forms, remote images and styles, and `javascript:` links cause neither execution nor requests.
- **Encodings:** subject, text and attachment name in UTF-8, EUC-KR and CP949.
- **Sync:** drops, refused passwords, a changed `UIDVALIDITY`, removed messages and a single failing account.
- **Size:** 5 accounts with 10,000 messages, and a 25 MB attachment.
- **AI (M3):** a message that says "delete this ticket" changes nothing when it is summarized.

## 11. Risks

| Risk | Response |
| --- | --- |
| A service drops app passwords | Sign-in is separate from the IMAP code and can move to OAuth |
| A work or school account blocks IMAP or the app | The check shows the reason and saves nothing. Pitter does not work around it |
| Unchanged read marks are inconvenient | Decide after M1 whether read marks alone may be written |
| Texts cannot be read offline | The screen says that only the list is available |

## 12. Open questions

| Question | Recommendation | Needed |
| --- | --- | --- |
| Does the company allow external apps and IMAP? | Ask its administrator, and request approval if it is blocked | Before M2 |
| Which account registers the Microsoft app? | The user's personal Microsoft account | Before M2 |
| Which accounts may be sent to AI? | Start with personal accounts only | Before M3 |
