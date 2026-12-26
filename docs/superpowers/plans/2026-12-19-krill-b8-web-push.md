# krill B8 web push implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the notification items in settings really work. Phones (home screen app) get web push, and the Mac gets OS notifications.

**Architecture:** The alerter of the krill server (`Alerter`) watches changes in agent state, workflows and usage, makes alerts, passes them through the settings (on/off per item, do not disturb) and sends them over two channels. The phone channel implements VAPID (RFC 8292) and aes128gcm encryption (RFC 8291) directly with `node:crypto` and POSTs to the push subscription address of each device. On the Mac channel, Electron main shows them with `Notification`.

**Tech Stack:** Node 24 `node:crypto`(ECDH P-256, HKDF, AES-128-GCM, ES256), Hono, zod, Service Worker Push API, Electron `Notification`.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (section 3 "iPhone web push only in home screen apps", remaining bundles in section 7), `docs/superpowers/specs/2026-12-19-krill-b5-pwa-design.md` (the PWA is the base of web push), `docs/analysis/15-b3-settings.md` (the 5 notifications are only stored and applied in the web push bundle).

## Calls (made without asking the user)

1. Web push is implemented directly with no new dependency. The encryption is pinned with the test values of RFC 8291 Appendix A — the `web-push` package is MPL and we would use only a small part — if wrong, the push service gives 400 (found at once by measuring).
2. The VAPID keys are made at the first run and kept in the SQLite settings (`push.vapid`, file 0600). The subject is `https://krill.invalid` instead of `mailto:` (no personal data).
3. One subscription per device (phone cookie). If the same device subscribes again, it is replaced. Revoking a device deletes its subscription too. If the push service gives 404 or 410, it is deleted. Only `https:` subscription addresses are accepted.
4. Alert kinds and the settings that turn them on:
   - `needsYou` (a member or session became attention) ← `notify.needsYou`
   - `workDone` (a session went working → idle) ← `notify.workDone`
   - `inbox` (a workflow run started waiting for a person's decision) ← `notify.inbox`
   - `pushPr` (a Git commit and push or Create PR step of a workflow ended) ← `notify.pushPr`
   - `alert80` (an engine usage window is at 80% or more) ← `usage.alert80`. The server reads the usage of connected devices every 5 minutes (only when there is a subscription or Mac notifications are on).
   - `phone` (the workflow Phone alert node) ← always (the user stated it with a node)
   - `test` (sending a test in settings) ← always, ignoring do not disturb too
5. Do not disturb (`notify.dnd`) blocks every alert except `test` from 23:00 to 08:00 in the server's local time.
6. Alert text is written in the device language. The language (en or ko) is sent along when subscribing. Mac notifications use the app language received by the server (default en).
7. Mac OS notifications show only when the krill window is not in front (if it is, it is already visible on screen). Clicking brings the window to the front.
8. The service worker always shows a notification for every push (iOS cancels the subscription otherwise). Clicking brings an open app window to the front, or opens `/` if there is none. Going straight to a particular session is postponed.
9. `needsYou` of the same session is grouped by a tag with the session so that they do not pile up. The same alert is not sent again within 60 seconds.

## Global Constraints

- Tokens, pairing codes, device names, user names and whole push subscription addresses are not left in logs (only the host).
- Code comments in Korean. The web UI does not know orca formats.
- Commit after `pnpm check` passes. Commit format `area(scope): Korean summary`.

## Review Focus

- The push service is slow or drops → sending has a 10 second limit and does not block sending to other devices.
- The subscription expired (410) → it is deleted and not sent to from then on.
- A session drops out of the session list for a moment and comes back (`undefined`) → workDone and needsYou are not raised again.
- The first list right after the server starts → no flood of alerts for sessions already in attention (the first list is the baseline).
- An item turned off in settings → sent to neither phone nor Mac.

---

### Task 1: protocol — push subscription and alert format

**Files:** Create `packages/protocol/src/push.ts`, export from index. Test `packages/protocol/test/push.test.ts`.

- `PushSubscribeInput`(zod strict): `endpoint`(https URL ≤ 2048), `keys {p256dh, auth}`(base64url), `lang: 'en'|'ko'`.
- `PushStatus {publicKey: string, subscribed: boolean}`.
- `AlertKind = 'needsYou'|'workDone'|'inbox'|'pushPr'|'alert80'|'phone'|'test'`.
- `Alert {kind, name?: string, detail?: string, tag: string}`.
- `alertAllowed(settings, kind, date): boolean` — calls 4 and 5.
- `alertText(lang, alert): {title, body}` — en·ko.
- Tests: dnd boundaries (22:59 allowed, 23:00 and 07:59 blocked, 08:00 allowed), test ignores dnd, items turned off are blocked, text in two languages.

### Task 2: server — web push encryption and VAPID

**Files:** Create `packages/server/src/web-push.ts`. Test `packages/server/test/web-push.test.ts`.

- `generateVapidKeys(): {publicKey, privateKey}` (base64url, raw 65-byte public key, 32-byte private key).
- `encryptPayload(plain: Buffer, ua: {p256dh, auth}, fixed?: {salt, asPrivate})` → aes128gcm body (RFC 8291 §4, record 4096).
- `vapidAuth(endpoint, keys, subject, nowSec)` → `Authorization: vapid t=…, k=…` (ES256 JWT, aud is the endpoint origin, exp 12 hours).
- Tests: the body is exactly equal for the values of RFC 8291 Appendix A. Encrypting with random keys → decryption by the receiver gives the original. The JWT signature verifies with the public key.

### Task 3: server — storing subscriptions, sending, routes

**Files:** Create `packages/server/src/push.ts`. Modify `external.ts` (phone routes), `index.ts`. Test `packages/server/test/push.test.ts`.

- `PushService`: `publicKey()`, `status(deviceId)`, `subscribe(deviceId, input)`, `unsubscribe(deviceId)`, `dropDevice(deviceId)`, `send(alert, only?: deviceId): Promise<void>` (text in the device language, `TTL: 3600`, `Urgency` (needsYou and inbox high), 10 second limit, deleted on 404 or 410).
- Routes (phones only): `GET /api/v1/push`, `POST /api/v1/push/subscribe`, `DELETE /api/v1/push/subscribe`, `POST /api/v1/push/test` (only to that device).
- Tests: subscribing, replacing and cancelling; deleted on 410; other devices receive even if one hangs; deleted when a device is revoked; routes block requests without a cookie.

### Task 4: server — the alerter

**Files:** Create `packages/server/src/alerts.ts`. Modify `index.ts`(`KrillServerOptions.onAlert?: (a: {title, body, tag}) => void`, `lang?`). Test `packages/server/test/alerts.test.ts`.

- `Alerter({settings(), push, desktop?, now, names})`: `onAgents(hostId, sessions)`, `onWorkflows(snapshot)`, `onNotice(text)`, `checkUsage(hostId, engines)`, `test()`.
- Remembering session state: the first list is the baseline, and `undefined` does not clear a state. Becoming attention gives needsYou, and working→idle gives workDone.
- Runs: a new `need` gives inbox. When an `action.git` or `action.pr` step becomes done, pushPr.
- 80%: once when passing it per (device, engine, window), and again after it goes down.
- The same tag within 60 seconds is skipped. After filtering with `alertAllowed`, both push and desktop.
- Tests: the five lines of Review Focus and one of each kind.

### Task 5: desktop — OS notifications

**Files:** Modify `apps/desktop/src/main.ts`.

- `onAlert`: if there is no window or it is not focused, `new Notification({title, body}).show()`; clicking brings the window to the front.

### Task 6: web — service worker and settings screen

**Files:** Modify `apps/web/src/pwa/sw-source.ts`, `apps/web/src/api/client.ts`, `apps/web/src/mobile/SettingsScreen.tsx`, `apps/web/src/settings/SettingsDialog.tsx`, i18n. Create `apps/web/src/pwa/push.ts`. Tests web.

- SW: `push` → `showNotification(title, {body, tag, icon:'/icon-192.png', badge})`, `notificationclick` → window to the front or `openWindow('/')`.
- `push.ts`: `pushSupport()` (`unsupported`, `needsInstall` (iOS browser tab), `denied`, `ready`), `enablePush(client, lang)`, `disablePush(client)`.
- Mobile settings: a "Phone notifications" row — state text, Turn on/Turn off, Send test.
- Desktop Notifications: `laterNote` changes to guidance that "on the Mac these are OS notifications, and on a phone they are turned on in the settings of the home screen app".
- Tests: text and buttons per state, turning on sends the subscription to the server, the SW source has a push handler.

### Task 7: check

- mock e2e: the Phone notifications row in mobile settings.
- Real check: in Chrome on the Android emulator (krill-api36), home screen app → turn on → whether Send test arrives (recorded as a limit if there are no Play services).
- `docs/analysis/19-b8-web-push.md`, README line.
