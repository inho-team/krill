# krill B8 웹 푸시 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 설정의 알림 항목이 실제로 동작하게 한다. 폰(홈 화면 앱)에는 웹 푸시로, 맥에는 OS 알림으로 보낸다.

**Architecture:** krill 서버의 알림기(`Alerter`)가 에이전트 상태·워크플로우·사용량 변화를 보고 알림을 만들고, 설정(항목별 켜기, 방해 금지)을 거쳐 두 통로로 보낸다. 폰 통로는 VAPID(RFC 8292)와 aes128gcm 암호화(RFC 8291)를 `node:crypto`로 직접 구현해 각 기기의 푸시 구독 주소로 POST한다. 맥 통로는 Electron main이 `Notification`으로 띄운다.

**Tech Stack:** Node 24 `node:crypto`(ECDH P-256, HKDF, AES-128-GCM, ES256), Hono, zod, Service Worker Push API, Electron `Notification`.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`(3절 "iPhone 웹 푸시는 홈 화면 앱에서만", 7절 남은 묶음), `docs/superpowers/specs/2026-12-19-krill-b5-pwa-design.md`(PWA가 웹 푸시의 바탕), `docs/analysis/15-b3-settings.md`(알림 5개는 저장만 하고 웹 푸시 묶음에서 적용).

## 판단(사용자에게 묻지 않고 정함)

1. 새 의존성 없이 웹 푸시를 직접 구현한다. RFC 8291 부록 A의 시험 값으로 암호화를 고정한다 — `web-push` 패키지는 MPL이고 쓰는 부분이 작다 — 틀리면 푸시 서비스가 400을 낸다(실측으로 바로 드러남).
2. VAPID 키는 첫 실행 때 만들어 SQLite 설정(`push.vapid`, 파일 0600)에 둔다. subject는 `mailto:` 대신 `https://krill.invalid`(개인 정보 없이).
3. 구독은 기기(폰 쿠키)마다 하나. 같은 기기가 다시 구독하면 바꾼다. 기기를 해제하면 구독도 지운다. 푸시 서비스가 404·410이면 지운다. 구독 주소는 `https:`만 받는다.
4. 알림 종류와 켜는 설정:
   - `needsYou`(팀원·세션이 attention이 됨) ← `notify.needsYou`
   - `workDone`(세션이 working → idle) ← `notify.workDone`
   - `inbox`(워크플로우 실행이 사람 결정을 기다리기 시작) ← `notify.inbox`
   - `pushPr`(워크플로우의 Git commit·push, Create PR 단계가 끝남) ← `notify.pushPr`
   - `alert80`(엔진 사용량 창이 80% 이상) ← `usage.alert80`. 서버가 5분마다 연결된 기기의 사용량을 읽는다(구독이 있거나 맥 알림이 켜졌을 때만).
   - `phone`(워크플로우 Phone alert 노드) ← 항상(사용자가 노드로 명시)
   - `test`(설정의 시험 보내기) ← 항상, 방해 금지도 무시
5. 방해 금지(`notify.dnd`)는 서버 지역 시각 23:00–08:00에 `test`를 뺀 모든 알림을 막는다.
6. 알림 문구는 기기 언어로 쓴다. 구독할 때 언어(en·ko)를 함께 보낸다. 맥 알림은 서버가 받은 앱 언어(기본 en)를 쓴다.
7. 맥 OS 알림은 krill 창이 앞에 있지 않을 때만 띄운다(창이 앞이면 화면에 이미 보인다). 누르면 창을 앞으로.
8. 서비스 워커는 푸시마다 알림을 반드시 띄운다(iOS는 안 띄우면 구독을 끊는다). 누르면 열린 앱 창을 앞으로, 없으면 `/`를 연다. 특정 세션으로 바로 가는 것은 미룬다.
9. 같은 세션의 `needsYou`는 tag를 세션으로 묶어 겹쳐 쌓이지 않게 한다. 같은 알림은 60초 안에 다시 보내지 않는다.

## Global Constraints

- 토큰, 페어링 코드, 기기 이름, 사용자 이름, 푸시 구독 주소 전체를 로그에 남기지 않는다(호스트만).
- 코드 주석은 한국어. 웹 UI는 orca 형식을 모른다.
- `pnpm check` 통과 뒤 커밋. 커밋 형식 `영역(범위): 한국어 요약`.

## Review Focus

- 푸시 서비스가 느리거나 끊김 → 보내기는 10초 제한, 다른 기기 전송을 막지 않는다.
- 구독이 만료(410) → 지우고 다음부터 보내지 않는다.
- 세션 목록에서 잠깐 빠졌다 돌아옴(`undefined`) → workDone·needsYou를 다시 내지 않는다.
- 서버 시작 직후 첫 목록 → 이미 attention인 세션에 알림을 쏟지 않는다(첫 목록은 기준선).
- 설정을 끈 항목 → 폰과 맥 모두 보내지 않는다.

---

### Task 1: 프로토콜 — 푸시 구독·알림 형식

**Files:** Create `packages/protocol/src/push.ts`, export from index. Test `packages/protocol/test/push.test.ts`.

- `PushSubscribeInput`(zod strict): `endpoint`(https URL ≤ 2048), `keys {p256dh, auth}`(base64url), `lang: 'en'|'ko'`.
- `PushStatus {publicKey: string, subscribed: boolean}`.
- `AlertKind = 'needsYou'|'workDone'|'inbox'|'pushPr'|'alert80'|'phone'|'test'`.
- `Alert {kind, name?: string, detail?: string, tag: string}`.
- `alertAllowed(settings, kind, date): boolean` — 판단 4·5.
- `alertText(lang, alert): {title, body}` — en·ko.
- 시험: dnd 경계(22:59 허용, 23:00·07:59 막음, 08:00 허용), test는 dnd 무시, 끈 항목 막음, 문구 두 언어.

### Task 2: 서버 — 웹 푸시 암호화와 VAPID

**Files:** Create `packages/server/src/web-push.ts`. Test `packages/server/test/web-push.test.ts`.

- `generateVapidKeys(): {publicKey, privateKey}`(base64url, raw 65바이트 공개키, 32바이트 비밀키).
- `encryptPayload(plain: Buffer, ua: {p256dh, auth}, fixed?: {salt, asPrivate})` → aes128gcm 본문(RFC 8291 §4, 레코드 4096).
- `vapidAuth(endpoint, keys, subject, nowSec)` → `Authorization: vapid t=…, k=…`(ES256 JWT, aud는 endpoint origin, exp 12시간).
- 시험: RFC 8291 부록 A 값으로 본문이 정확히 같다. 무작위 키로 암호화 → 받는 쪽 복호화가 원문. JWT 서명이 공개키로 검증된다.

### Task 3: 서버 — 구독 저장과 보내기, 경로

**Files:** Create `packages/server/src/push.ts`. Modify `external.ts`(폰 경로), `index.ts`. Test `packages/server/test/push.test.ts`.

- `PushService`: `publicKey()`, `status(deviceId)`, `subscribe(deviceId, input)`, `unsubscribe(deviceId)`, `dropDevice(deviceId)`, `send(alert, only?: deviceId): Promise<void>`(기기 언어로 문구, `TTL: 3600`, `Urgency`(needsYou·inbox high), 10초 제한, 404·410이면 지움).
- 경로(폰만): `GET /api/v1/push`, `POST /api/v1/push/subscribe`, `DELETE /api/v1/push/subscribe`, `POST /api/v1/push/test`(그 기기에만).
- 시험: 구독·바꾸기·해제, 410이면 지움, 한 기기가 멈춰도 다른 기기는 받음, 기기 해제 시 지움, 경로가 쿠키 없는 요청을 막음.

### Task 4: 서버 — 알림기

**Files:** Create `packages/server/src/alerts.ts`. Modify `index.ts`(`KrillServerOptions.onAlert?: (a: {title, body, tag}) => void`, `lang?`). Test `packages/server/test/alerts.test.ts`.

- `Alerter({settings(), push, desktop?, now, names})`: `onAgents(hostId, sessions)`, `onWorkflows(snapshot)`, `onNotice(text)`, `checkUsage(hostId, engines)`, `test()`.
- 세션 상태 기억: 첫 목록은 기준선, `undefined`는 상태를 지우지 않는다. attention이 되면 needsYou, working→idle이면 workDone.
- 실행: `need`가 새로 생기면 inbox. `action.git`·`action.pr` 단계가 done이 되면 pushPr.
- 80%: (기기, 엔진, 창)별로 넘을 때 한 번, 내려가면 다시.
- 60초 안 같은 tag는 건너뜀. `alertAllowed`로 거른 뒤 push·desktop 둘 다.
- 시험: Review Focus 다섯 줄과 각 종류 하나씩.

### Task 5: 데스크톱 — OS 알림

**Files:** Modify `apps/desktop/src/main.ts`.

- `onAlert`: 창이 없거나 포커스가 아니면 `new Notification({title, body}).show()`, 누르면 창을 앞으로.

### Task 6: 웹 — 서비스 워커와 설정 화면

**Files:** Modify `apps/web/src/pwa/sw-source.ts`, `apps/web/src/api/client.ts`, `apps/web/src/mobile/SettingsScreen.tsx`, `apps/web/src/settings/SettingsDialog.tsx`, i18n. Create `apps/web/src/pwa/push.ts`. Tests web.

- SW: `push` → `showNotification(title, {body, tag, icon:'/icon-192.png', badge})`, `notificationclick` → 창 앞으로 또는 `openWindow('/')`.
- `push.ts`: `pushSupport()`(`unsupported`·`needsInstall`(iOS 브라우저 탭)·`denied`·`ready`), `enablePush(client, lang)`, `disablePush(client)`.
- 모바일 설정: "Phone notifications" 줄 — 상태 문구, Turn on/Turn off, Send test.
- 데스크톱 Notifications: `laterNote`를 "맥에서는 OS 알림, 폰은 홈 화면 앱의 설정에서 켠다" 안내로 바꾼다.
- 시험: 상태별 문구·버튼, 켜기가 구독을 서버에 보냄, SW 원문에 push 처리기가 있음.

### Task 7: 점검

- mock e2e: 모바일 설정의 Phone notifications 줄.
- 실제 확인: Android 에뮬레이터(krill-api36)의 Chrome에서 홈 화면 앱 → 켜기 → Send test가 도착하는지(Play 서비스가 없으면 한계로 기록).
- `docs/analysis/19-b8-web-push.md`, README 줄.
