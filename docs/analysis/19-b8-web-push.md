# B8 web push check results

- Date: 2026-12-19
- Plan: [2026-12-19-krill-b8-web-push.md](../superpowers/plans/2026-12-19-krill-b8-web-push.md)
- Branch: `b8-web-push`

## What was built

- **Own web push implementation**: RFC 8291 (aes128gcm) and RFC 8292 (VAPID ES256) are implemented with `node:crypto`, without new dependencies. The output matches the test values in RFC 8291 Appendix A byte for byte. The VAPID keys are created on first start and kept in the SQLite settings.
- **Subscriptions**: one per phone (device cookie). Phone-only routes `GET /api/v1/push`, `POST·DELETE /api/v1/push/subscribe`, `POST /api/v1/push/test`. A subscription is deleted when the device is removed or the push service returns 404 or 410. Logs keep only the push service host.
- **Notifier**: actually applies the notification items in settings.
  - Needs you: when a session becomes attention
  - Work done: when a session goes from working to idle
  - Inbox: when a workflow run starts waiting for a human decision
  - Push · PR: when a workflow's Git commit, push or Create PR step ends
  - 80%: the server reads usage every 5 minutes and alerts once when a window passes 80%
  - The Phone alert node always sends, and do not disturb (23–8) blocks everything except the test send
  - The first value of each stream and any session seen for the first time are the baseline, so turning it on does not flood you with alerts. The same alert is not sent again within 60 seconds.
- **Mac OS notifications**: shown with Electron `Notification` when the krill window is not in front; clicking one opens the window. The text uses the OS language.
- **Phone**: the service worker shows a notification for every push (an iOS requirement), and tapping it brings the open window forward or opens a new one. Mobile settings have a "Phone notifications" row (turn on, turn off, send a test; an "Add to Home Screen" notice in an iPhone browser tab; notices for denied and unsupported).
- **Desktop settings**: the "applied later" text in Notifications was replaced with how to receive them on the Mac and the phone.

## Left out

| Item | Reason |
| --- | --- |
| Going straight to the session when a notification is pressed | It only opens the app. Next bundle |
| Wiki bundles, bot memory and orch decisions in Inbox | Those features do not exist yet. Workflow decisions only |
| GitHub push and PR events | There is no Webhook channel (after the Cloudflare bundle). Workflow steps only |
| Mac notifications following the app language | The language is set per screen (device), so the OS language is used |

## Tests

| Test | Result |
| --- | --- |
| `pnpm check` | Passed (protocol 30, orca-client 67, server 143, web 203, desktop 8) |
| Real device check (Android emulator, API 36 google_apis, Chrome 133) | Connected to an isolated krill server (fake orca) with `adb reverse`: pair → turn on Phone notifications (Allow in the Chrome permission prompt) → Send test → `krill / Notifications are working.` arrived in the notification shade. Changing a fake session from working → attention delivered `Probe session needs you / Open krill to answer.` (through FCM) |

## Learned from measurements

- Notification permission granted with CDP `Browser.grantPermissions` reverts when the connection drops, and Chrome then deletes the push subscription. FCM answered the next send as expired (404/410), and the server deleted the subscription as planned. Allowing it in the real permission prompt persists. The product behaves correctly; only the test method changed.
- The watcher can emit an empty list before the session snapshot. The baseline from the first list was then empty, so an alert went out for every session already waiting. Sessions seen for the first time no longer alert (test added).

## Final review changes

| Finding | Fix | Test |
| --- | --- | --- |
| A new notification with the same tag (session) replaces the old one silently (Work done after Needs you) | The service worker turns on `renotify` | Review 1 |
| Long decision or alert text exceeds the encryption limit and the whole notification is lost | The title is cut to 120 characters and the body to 400 | Review 2 |
| If the Mac data is deleted and the VAPID keys change, the phone keeps sending the old subscription and gets 403 forever | If the key differs, the subscription is deleted and recreated | Review 3 |
| With 1/256 probability the VAPID private key is saved as 31 bytes | Padded to 32 bytes | Review 10 |
| Errors when reading usage are silently swallowed | Logged with the first 8 characters of the device id | — |
| A timeout timer is left behind on every send, and redirects are followed | The timer is cleared at the end, and a redirect is an error | Existing tests |

Minor findings deferred to the next bundle: pairing the same phone again without removing it leaves the same subscription on two devices and sends twice; 80% passed during do not disturb is not reported in the morning; an exception in the notifier can block other handlers of the same event; subscription addresses are not limited to known push services; the Mac notification object is not retained, so a click may be lost; the record of session states keeps growing.

Kept by decision: sessions seen for the first time are the baseline; a working→idle change during a disconnect is reported on reconnection; Phone alert is excluded from duplicate filtering; the Mac reads usage every 5 minutes even without phone subscriptions; a subscription deleted by 410 shows as off only after the screen is reopened.
