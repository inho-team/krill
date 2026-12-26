# pitter mobile app A0 design: connecting and read-only lists

- Date: 2026-12-24
- Status: final (user approval, 2026-12-24)
- Parent design: [pitter mobile app design](2026-12-23-pitter-mobile-app-design.md), section 6.1 and A0 in section 9

## 1. Done when

1. The app installed on a real phone connects by scanning the QR on the computer or typing a code.
2. The Bots, Spaces, Computers and Tickets tabs show the current state. Changes on the computer appear by themselves.
3. Removing that phone's registration on the computer cuts the connection right away, and the app deletes the stored credential and shows `This phone was removed`.
4. The current mobile web and desktop app work as before.

Answering, chat, terminals, files and notifications are not in A0. Buttons for actions that do not work yet are not shown. Pressing a session or worktree shows only its status.

## 2. Confirmed in the current code

| Fact | Where confirmed |
| --- | --- |
| The phone submits an 8-character one-time code and gets a device token. The code works once within 5 minutes, and five wrong attempts discard every live code | `packages/server/src/one-time-codes.ts` |
| The server stores only the SHA-256 of the token | `packages/server/src/remote.ts` |
| The token is exchanged only through the `krill_device` cookie. Both HTTP and WebSocket look only at this cookie | `packages/server/src/external.ts` |
| Removing a registration closes open WebSockets with 4401. Connections are found by device id, not token | `packages/server/src/ws.ts` |
| WebSocket checks the origin only when there is an `Origin` | Same as above |
| Right after connecting, the computer, session, team and ticket lists are sent over WebSocket. The worktree tree comes from `GET /api/v1/hosts/:id/tree` | `packages/server/src/ws.ts`, `packages/server/src/http.ts` |
| Requests coming through Cloudflare must pass the Cloudflare Access login before the device check | `packages/server/src/cloudflare.ts` |
| WebSocket in React Native 0.88.2 can set request headers. Both iOS and Android add an `Origin` built from the address. HTTP requests do not get one. The server sets no cookie, so no cookie is sent either | Request headers received from the simulator and emulator |

The server features needed for the lists already exist. Only authentication and the registration response change in the server.

## 3. App authentication

### 3.1 The chosen method

**The app sends `Authorization: Bearer <device token>` instead of a cookie.** Creating, storing and removing tokens stay as they are.

| Method | Pros | Problems |
| --- | --- | --- |
| **A. Bearer token (chosen)** | The app keeps the token in secure storage and deletes it itself. HTTP and WebSocket use the same credential. When the web is deleted, only the cookie code has to go | While the server accepts two credentials, the rules have to be separated |
| B. The current cookie | The server does not change | The token stays in the system cookie store, so the app cannot decide how it is kept. A web method remains after the web is deleted |
| C. Sign every request with a key on the phone | A stolen token cannot be used on another device | Every request, WebSocket and download needs signing and replay protection |

C is not added now. The connection path is already https inside the tailnet, and admin features have a separate PIN.

### 3.2 Registration

```text
POST /api/v1/pair
{ "code": "ABCD2345", "name": "My phone", "client": "app" }

200  { ...current whoami response, "token": "<device token>" }   sets no cookie
```

- Without `client`, it sets a cookie exactly as now and does not put the token in the body.
- A `client: "app"` request with an `Origin` is refused. This leaves no way for a page in a browser to get a token in the body. It was confirmed that the app's HTTP requests have no `Origin` on either platform.
- Responses containing a token have `cache-control: no-store`.

### 3.3 Checking requests

- If there is an `Authorization`, only its value is checked. If it is wrong, the answer is 401 even with a valid cookie.
- The cookie is checked only when there is no `Authorization`.
- The desktop window's session token is not accepted on the external port, as now.
- WebSocket is checked with the same header on the upgrade request. The token is not put in the address.
- The `Origin` check does not change. No CORS response allowing other origins is added.
- The app does not send or store cookies in HTTP requests.

### 3.4 Storing on the phone

- On iOS it goes in the Keychain with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. It can be read only while unlocked and does not move to a new phone. This is decided again in A5 for answering notifications on the lock screen.
- On Android, the default backup exclusion of `expo-secure-store` is kept.
- On iOS, Keychain values can remain after the app is deleted. An install mark is kept in the app's storage, and without the mark any leftover token is deleted before starting.
- Tokens and registration codes never go into logs, error messages or screen recordings.

### 3.5 Removal

| Who | What it does |
| --- | --- |
| Computer | Uses the current removal. Open connections close with 4401 |
| App | Pressing `Disconnect` sends `DELETE /api/v1/pair` and removes **only its own device**. It does not ask for the admin lock |
| An app that was off | Deletes the token when the next request gets a 401 |

If the app disconnects while the server cannot be reached, only the token on the phone is deleted. It says that the registration on the computer remains.

The app deletes the token only on a 401 from the Pitter server (`code: unauthorized`) or a 4401. It does not delete it on connection errors, a 403, or a response that seems to come from another server.

## 4. Connection screen

1. **QR:** uses the QR the desktop shows now (`https://<address>/pair?code=<code>`) as is. Scan it with the scanner in the app. Scanning with the phone's own camera opens the mobile web, as now.
2. **Typing:** type the address and the code.
3. **Confirming:** shows the address to connect to and asks for a phone name. The code is sent only after pressing `Connect`.

- Only https addresses are accepted. Only development builds allow http for the emulator.
- If the path in the QR is not `/pair` or the code format is wrong, no request is sent.
- Denying the camera leads to typing. The microphone permission is not requested.
- The Tailscale app must be on on the phone. If the server cannot be reached, this is mentioned first.
- The app connects to one pitter server. Other computers are seen through that server, as now.

## 5. Connection states

| State | Screen |
| --- | --- |
| Connecting | If there is a last list, it stays with `Connecting` above it |
| Connected | Nothing is shown |
| Disconnected | The last list is dimmed with the time, such as `as of 12:40`. There is a button to reconnect |
| Removed | The lists and token are deleted and the connection screen opens |

- Reconnects at intervals that start at 0.25 seconds and double up to 5 seconds. Same as the current web.
- When the app goes to the background it closes the connection, and it reconnects right away when it comes forward.
- After reconnecting, the lists are replaced as a whole with those the server sends. They are not mixed with old lists.
- The last lists are kept only in memory. They are gone when the app is closed.
- Messages of an unknown kind are skipped without stopping the screen, and only the kind name goes in the development log. A known kind with a different shape is shown as an error.

The server adds `appApi: 1` to `whoami` and the registration response. If this value is missing or lower than what the app supports, the app says to update pitter on the computer; if it is higher, to update the app.

## 6. App structure

```text
apps/mobile/
  app/            screen routes (expo-router). Four tabs, connection, work status
  src/connection/ registration, token storage, HTTP and WebSocket, reconnecting
  src/state/      pure functions that turn server messages into lists
  src/ui/         tokens and shared parts from DESIGN.md
  src/i18n/       Korean and English
```

- Uses Expo SDK 58. Exact package versions are pinned to what `expo install` picks.
- The format exchanged with the server comes from `packages/protocol`. The same types are not written again in the app.
- Screen code from `apps/web` is not used, so that the app is not tied to it when the web is deleted.
- The app does not know orca formats either.
- The iOS and Android folders are generated by Expo and not committed.
- Dark and light follow the system setting.

**To check in the first task.** The following have not been run yet.

- `packages/protocol` writes imports like `./agent.js` while the actual files are `.ts`. Check that the app's bundler finds them. If not, fix it only in the app's bundler config.
- Check that pnpm's default install does not mix the React of the app and the web. The Expo docs say this is supported from SDK 54.
- Check that `pnpm check` and desktop packaging still work.

## 7. What the four tabs show

| Tab | Shown in A0 | Source |
| --- | --- | --- |
| Bots | The assistant, bots by team, sessions opened without a bot. The status is needs you, running, finished or idle | `teams.changed`, `agents.changed` |
| Spaces | Computers, projects, worktrees, sessions | `hosts.changed`, `GET /hosts/:id/tree`, `tree.changed` |
| Computers | Name, connection status | `hosts.changed` |
| Tickets | List and titles by status | `tickets.changed` |

Bots that need an answer go to the top with `Answer on the computer`. A1 changes this to answering.

Settings has only the connected address, this phone's name, Disconnect and the app version.

## 8. Work order

| Order | Work | Check |
| --- | --- | --- |
| 1 | Create an empty app, import `packages/protocol`, and look at WebSocket headers and `Origin` on both platforms | The app starts on an Android emulator and an iOS simulator. `pnpm check` passes |
| 2 | Bearer authentication, app registration, self-removal and `appApi` in the server | The server tests in section 9 |
| 3 | Connection screen, token storage, reconnecting, removal | Automated tests with a fake server |
| 4 | Four tabs and connection states | Compare with the mockup, 200% text, both themes |
| 5 | Install on a real phone | The four conditions in section 1 |

Item 2 can go out as its own PR. Existing behavior does not change without the app.

## 9. Verification

**Server (vitest)**
- App registration returns the token in the body and sets no cookie. The response of web registration is the same as now.
- App registration with an `Origin` is refused.
- HTTP and WebSocket open with Bearer. A wrong Bearer is 401 even with a valid cookie.
- Sending the session token as Bearer is still 401 on the external port.
- A WebSocket from another origin is 403 even with a valid Bearer.
- Removal closes open WebSockets with 4401, and the next request is 401.
- The app's self-removal does not delete other devices.
- On the Cloudflare port, a valid Bearer without the Access login is 403.

**App**
- State changes, reconnecting and QR parsing are tested with vitest, without screens.
- Registration, disconnect, reconnect and removal run automatically on the emulator and simulator. They use a test server and fake lists and never attach to sessions in real use.
- Search the logs and screen captures for tokens and codes.

## 10. To prepare

- This Mac has no iOS simulator runtime. It has to be downloaded.
- The Android SDK and emulator are there, but `ANDROID_HOME` points to a folder that does not exist. Pass the right path when building.
- Sign with the personal Apple developer team when installing on a real iPhone.

## 11. Confirmed (2026-12-24)

Development builds were checked with a test server (real server code with fake lists) on iPhone and iPad simulators (iOS 27.2) and an Android emulator (API 36, width 320).

| Check | iOS | Android |
| --- | --- | --- |
| Registering with an address and code | Works | Works |
| Registering by scanning a QR with the camera | Not seen, the simulator has no camera | Works |
| Four tabs, session and worktree screens, picking up changed states | Works | Works |
| Disconnect notice and automatic reconnecting | Works | Works |
| Removing on the computer | Works | Works |
| Disconnecting in the app | Works | Works |
| Registration remains after restarting the app | Works | Works |
| Light theme, large text | Works | Works |
| English | Works | Works |
| Landscape and tablet widths | Works | Not checked |

A real phone, an https address, a release build and screen readers have not been checked yet. The done conditions in section 1 are met only after checking on a real phone.

## 12. Decided

The user decided these as recommended on 2026-12-24.

| Item | Decision | Reason |
| --- | --- | --- |
| Connection path | A0 is Tailscale only | Cloudflare needs a separate Access login in the app. It is added after A1 if needed. Until then, a QR with a Cloudflare address says it is not supported |
| Face ID or fingerprint when opening the app | In settings, off by default | The phone already has a lock, and this app is opened often. Turning it on only covers the screen. The answer to a lost phone is removing its registration |
| iPhone signing team and app id | Personal team, `dev.pitter.mobile` | The user chose the personal team. Changing the app id later makes it a different app, so it is set at the start |
