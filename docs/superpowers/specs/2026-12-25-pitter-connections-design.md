# Connections (SSH, SFTP, FTP, DB, Windows remote) design

- Date: 2026-12-25
- Status: approved (user, 2026-12-25). "My calls" are looked at again through use
- Implementation plans: [C1](../plans/2026-12-25-pitter-connections-c1.md), [C2 draft](../plans/2026-12-25-pitter-connections-c2.md)
- Parent design: [krill design](2026-12-18-krill-design.md), [long-term roadmap](2026-12-23-krill-roadmap.md)
- Related: [screen module design](2026-12-19-krill-screen-design.md), [remote parity design](2026-12-20-krill-remote-parity-design.md)

## 1. Intent

Connecting to servers, moving files, looking into databases and operating a Windows PC are all done inside Pitter. Today this means opening a terminal program, WinSCP, DataGrip or DBeaver, and a remote desktop app separately.

What differs from existing features is that this deals with counterparts that have no orca app (ordinary servers, databases, Windows PCs). All existing features talk to devices with the orca app or the Pitter daemon installed.

## 2. What the user decided (2026-12-25)

| Item | Decision |
| --- | --- |
| Nature of SSH, SFTP and FTP | A connection tool like WinSCP. It handles only terminals and files. SSH devices are not put in Spaces to run agents and worktrees |
| DB types | All of PostgreSQL, MySQL/MariaDB, SQLite, SQL Server, Oracle, MongoDB and Redis |
| DB level | The level of DataGrip. Stored procedure debugger, schema and data comparison and migration scripts are included too |
| Windows remote | Build a new RDP client, and also go ahead with the already planned screen module S4 (Windows) |
| Where connections start | They go out only from the Pitter server on the local Mac. Internal networks are reached through SSH tunnels |
| Order of bundles | As in section 7. C1 starts after the ongoing screen merges are finished |
| Lock on the phone | The admin lock is required only for connections marked PROD and when opening RDP |
| Entry point | A "Connections" button is added to the left icon rail |
| Left side of the file panes | Folders on Pitter devices |

## 3. Goals, non-goals, anti-goals

**Goals**

- Save connections and open them in one step. The same features work in the Mac window, on the phone and on the tablet.
- Use SSH terminals in the same form as existing terminal tabs.
- Browse, upload, download, and open and edit remote files (SFTP, FTP, FTPS).
- Connect to a DB, view its structure, run SQL, and edit and export results.
- Connect to a Windows PC over RDP, and view and control its screen.

**Non-goals**

- Running agents and worktrees on SSH devices (user decision).
- Connections that start from the remote Mac or the Windows host (user decision). Use an SSH tunnel when needed.
- Agents using SSH or DBs through the `pitter` command. Decided after using the screens (my call).
- RDP sound, printers and drive mapping (my call, for the first bundle).

**Anti-goals**

- Passwords or private keys remain in plain text in the DB, logs, screenshots or phone browser storage.
- The host key of a server seen for the first time is accepted without asking, or a changed key is accepted silently.
- Remote files are overwritten or deleted without confirmation. `UPDATE` or `DELETE` without `WHERE`, or `DROP`, is run without confirmation.
- Drivers and connections stay in memory even while connections are not used.
- A large result is read all at once and the server or phone screen freezes.

## 4. Confirmed facts

Read from the Pitter code and documents.

- The server's only dependencies are `hono`, `ws`, `zod`, `tldts` and workspace packages. There are no SSH, FTP or DB drivers (`packages/server/package.json`).
- The terminal relay (`packages/server/src/terminal-relay.ts`) is tied to terminal subscriptions of an orca connection (`OrcaConnection`). To put SSH terminals on the same screen, it has to be changed to accept one more source. Windows daemon terminals already come in as a source that is not orca, so read that path first and match it.
- The web screens use xterm.js for terminals and CodeMirror 6 for editing (`apps/web/package.json`). The SQL editor can use CodeMirror as is.
- Secrets are locked with Electron `safeStorage` and kept in files. The server receives them through the `seal` and `open` functions (`apps/desktop/src/main.ts`).
- Storage is one file, `pitter.db`. In `origin/main`, items are kept by kind in the document (`docs`) area of `store.ts`. `storage/migrations.ts`, which splits tables, is in other work that is not merged yet. When that work is merged, a step is added to move the three kinds of connection documents (`connection`, `connection-secret`, `connection-host-key`).
- There is an admin lock (PIN, passkey) used when changing risky settings from the phone (`packages/server/src/admin-lock.ts`).
- The left icon rail (`apps/web/src/chrome/AppRail.tsx`) stays (user decision 2026-12-24).
- In the screen module, S1 and S2 (macOS) are merged and S4 (Windows) is only planned. The screen tab and input handling (`apps/web/src/screen`) are candidates for reuse in the RDP screen.
- The parent design's non-goals include "krill does not build a terminal engine itself". For SSH terminals the server holds the session directly, so an exception is added to that sentence. It still does not create PTYs (the sshd of the other server opens them).

**Confirmed in C1 task 1 (2026-12-25, `ssh2` 2.0.0, MIT).**

- Results were the same on Node 26 and on the Node of Electron 45.8.2. The optional native modules (`cpu-features`, its own crypto module) were not built at install time, and it connects without them.
- Authentication: password, private key (ed25519, RSA, with a passphrase), `ssh-agent` and answering prompts all work. If the passphrase of a private key is wrong, there is an error before connecting.
- Host key: the key offered by the server can be received and compared directly, and if it is refused, authentication does not start. The fingerprint can be produced in the same form as OpenSSH's `SHA256:` value.
- Two shells run separately in one connection, and size changes reach the server. A counterpart that does not answer was noticed in 0.6 seconds with keepalive (interval 0.2 seconds, 2 times).
- Memory (RSS): about 5–9MB when loaded, and about 12MB more when one connection is opened.
- The desktop build (esbuild, one file) fails because it cannot resolve `cpu-features`. Leaving `cpu-features` and `*.node` out of the bundle makes it bundle, and the bundled file also connects from another folder. This goes into `apps/desktop/scripts/build.mjs` in C1 task 5.
- The test sshd is started inside the tests with the server feature of `ssh2`. No container is needed.
- It has not been run on Windows yet. CI will confirm it.

**Not confirmed.** The other libraries in section 6 below are candidates. Their license, behavior in the Electron main process, Windows build and memory are checked in the first task of each bundle. If something does not work, stop and decide again.

## 5. Structure

```text
Screens (Mac window, phone, tablet) ─ Pitter API (WS, HTTP) ─► Pitter server (local Mac)
                                                 │
                                                 ├─ SSH ──► server (terminal, SFTP, tunnel)
                                                 ├─ FTP, FTPS ──► server
                                                 ├─ DB drivers ──(direct or SSH tunnel)──► DB
                                                 └─ RDP ──► Windows PC
```

- The server makes all connections. Screens know only Pitter formats. Driver and protocol formats do not leak to the screens (the same as the rule that keeps orca formats only in `packages/orca-client`).
- Code for each protocol goes in a new package, `packages/connections` (my call). The server loads this package only when needed.
- Phones and tablets use the same connections through the server. Files uploaded from and downloaded to the phone pass through the server.
- When the local Mac sleeps, connections drop. This is the same as other features today.

### 5.1 Connection list

- Fields: name, type (SSH, FTP, DB type, RDP), address, port, user, authentication method, group, color, SSH connection to go through (tunnel).
- Secrets (passwords, private key passphrases, DB passwords) are locked with `safeStorage`. Only the locked value or its location goes in `pitter.db`.
- A private key is stored by pointing to a file path or by pasting it. Whether `ssh-agent` and reading `~/.ssh/config` are supported is checked in C1.
- For the host key, the fingerprint is shown and accepted on the first connection. If it changes, the connection stops and the old and new fingerprints are shown together.
- Creating a connection or changing a secret on the phone requires releasing the admin lock. Stored secrets are never shown again on any screen.
- The entry point is a new "Connections" button in the left icon rail (my call). Pressing it shows the list by group in the left panel, and opening a connection creates a tab in the center.

### 5.2 SSH terminal

- Opening a connection creates a terminal tab. Splitting, fonts and fitting to phone size are the same as existing terminal tabs.
- The server collects the output of the SSH channel and gives it to screens that attach late. Whether to keep the session when the screen closes or to disconnect is a setting (my call, disconnect by default).
- One connection can use several terminals and SFTP together (one SSH connection, several channels).
- Port forwarding (local → remote) is used first for DB tunnels. A feature to create it directly on screen is decided later.

### 5.3 Files (SFTP, FTP, FTPS)

- Two panes, like WinSCP. The left is a folder on a Pitter device and the right is the remote server (my call). On the phone one pane is shown at a time, and files on the phone can be uploaded or files downloaded to the phone.
- Operations: list, upload, download, new folder, rename, delete, change permissions (SFTP), open, edit and save.
- Transfers are shown as a queue and can be stopped or restarted. If the same name exists, it asks whether to overwrite. Deleting shows the targets first.
- Saving happens only if the remote file has not changed since it was opened (comparing modified time and size). If it has changed, it asks.
- FTP has no encryption. When a connection is created, this is stated and FTPS is suggested first.

### 5.4 DB

The screen consists of a structure tree on the left, and a SQL editor and result table in the center.

| Stage | Features |
| --- | --- |
| Stage 1 | Connecting (direct, SSH tunnel, TLS), structure tree (DB, schema, table, view, index, function), SQL editor (syntax colors, run selection, several tabs, history), result table (sort, filter, paged reading), canceling a run, CSV and JSON export |
| Stage 2 | Editing in the result table and applying at once, structure-aware autocomplete, viewing execution plans, viewing DDL, screens to create and alter tables, ER diagram, CSV import, manual transaction mode, viewing sessions and locks |
| Stage 3 | Comparing the structure of two DBs and making scripts to align them, data comparison, stored procedure debugger (only for types whose DB offers debugging) |

- Each driver implements "read structure, run, cancel, convert types" with the same interface. Screens do not need to know the type.
- Results are read 500 rows at a time by default (my call). To see more, the next batch is requested.
- Each connection has "Read only" and "PROD" marks. PROD connections stand out with a color on the tab, and statements that change data are confirmed before running.
- `UPDATE` and `DELETE` without `WHERE`, `DROP` and `TRUNCATE` show the target and ask for confirmation on any connection.
- MongoDB and Redis are not table structures. MongoDB gets its own view of collections and documents (JSON), and Redis its own key tree and views by type.
- SQLite is a file. Only files on the local Mac and copies fetched over SFTP are opened (my call). Opening files on other devices directly is not decided.
- Unused connections are closed after a set time, and unused drivers are not loaded.

### 5.5 Windows remote

- **RDP:** the server connects over RDP, receives the screen and draws it on the web screen. Input reuses the screen module's handling (releasing held keys, Korean/English toggle, dragging).
- **Screen module S4:** follows the [screen module design](2026-12-19-krill-screen-design.md) as is. This document sets only the order.
- Both methods appear as one kind of tab. The only difference is how they connect (my call).
- RDP is the most uncertain part of this document. How to draw it in a browser and how fast it is are unknown, so a throwaway test comes first (the same procedure as when the screen module measured noVNC and dropped it).

## 6. Library candidates

| Area | Candidate | To check |
| --- | --- | --- |
| SSH, SFTP | `ssh2` (settled, section 4) | Reading `~/.ssh/config`. SFTP works ([C2 draft](../plans/2026-12-25-pitter-connections-c2.md) section 1) |
| FTP, FTPS | `basic-ftp` | Servers that are not UTF-8. Passive mode, Korean names and resuming work (C2 draft section 1) |
| PostgreSQL | `pg` | Canceling, reading large results in parts |
| MySQL, MariaDB | `mysql2` | Same items |
| SQLite | Node's built-in `node:sqlite` or what `pitter.db` uses | Whether it can be used with Electron's Node version |
| SQL Server | `tedious` | Windows authentication |
| Oracle | `oracledb` (thin mode) | Whether it connects without a client install, license |
| MongoDB | `mongodb` | Bundle size |
| Redis | `redis` or `ioredis` | Clusters |
| RDP | Apache Guacamole (`guacd`), FreeRDP, IronRDP | Speed, how it is installed, license, Korean input |

The license of every new dependency is checked, and if code is copied in, it is recorded in that package's `NOTICE.md`.

## 7. Bundles

| Bundle | Content | Done when (in the installed app) |
| --- | --- | --- |
| **C1** | Connection list, keeping secrets, host key check, SSH terminal | Connect to a saved server from the Mac window and the phone and run a command. A server whose key changed stops and is reported |
| **C2** | SFTP, FTP and FTPS file panes, transfer queue, open and edit | Upload and download a folder, and edit and save a remote config file |
| **C3** | DB stage 1: PostgreSQL, MySQL/MariaDB, SQLite | Connect to a DB behind an SSH tunnel, query it and export the result. Cancel a long query |
| **C4** | DB stage 1: SQL Server, Oracle, MongoDB, Redis | The same conditions for each type |
| **C5** | DB stage 2 | Apply values edited in the result table, and view an execution plan and an ER diagram |
| **C6** | DB stage 3 | Get the structure difference between two DBs as a script, and run a procedure line by line |
| **C7** | RDP: test → implementation | Connect to a Windows PC, write in Korean and move windows |
| **S4** | Screen module for Windows | The conditions in the screen module design |

- The user approved the order and splitting the DB types into C3 and C4 (2026-12-25). Putting DB stage 3 in C6 is my call.
- Debuggers work differently in each DB (some types need an extension or a dedicated package). The first task of C6 checks which types work, and for types that do not, the button is disabled and the reason shown.
- Each bundle is installed and used, and the plan for the next one is settled after feedback.
- Each bundle builds the phone and tablet screens together. The completion criteria in section 4 of the roadmap (checks, 390, 820 and 1440 widths, simulator and emulator, result document) are used as they are.

## 8. Verification

- **Test counterparts:** servers and DBs in real use are not used in tests. The test sshd, FTP server and DBs are started by the tests and deleted at the end. How they are started (containers and so on) is decided in C1.
- **Secrets:** after saving, search `pitter.db`, logs and API responses for plain text.
- **Host key:** test three cases: first time, same, changed.
- **Files:** a large file (1GB), Korean names, resuming an interrupted transfer, refusing to save a file changed at the same time.
- **DB:** whether server memory stays within the limit while a query of 1,000,000 rows is read in parts, whether canceling really stops execution on the DB side, and the confirmation window for dangerous statements.
- **Memory:** measure the whole app's memory with and without connections in use, before and after each bundle.
- **RDP:** measure frames per second and key latency with the same method as the screen module.

## 9. Risks

| Risk | Response |
| --- | --- |
| The scope is large (4 protocols, 7 DBs) | Cut into bundles, and settle the next one after using each |
| Drivers increase resident memory and the bundle | Load only when used, and measure before and after each bundle |
| Losing the phone opens up servers and DBs too | Decide whether opening a connection itself needs the admin lock (section 10 below) |
| RDP cannot be drawn smoothly in a browser | Test first, and if it misses the criteria, decide again with the user |
| A production DB is changed by mistake | PROD mark, read only, confirmation before running |
| Another session edits the same screen files | Before starting, check "Scope held by other sessions" in the [remaining work ledger](../plans/2026-12-24-pitter-remaining-work.md) |

## 10. For the user to decide

C1 can start with the decisions in section 2. What remains is below.

| Question | Recommendation | Needed by |
| --- | --- | --- |
| SSH sessions whose screen was closed | Disconnect (can be kept with a setting) | When C1 is checked |
| Rows of a result read at once | 500 rows | Before C3 starts |
| SQLite files on other devices | Open only copies | Before C3 starts |
| What to leave out of RDP (sound, printers, drives) | Leave out | Before C7 starts |
