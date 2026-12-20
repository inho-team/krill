# krill 원격 동등화 R2(추가 잠금과 원격 관리) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 폰과 태블릿에서 PIN이나 Face ID·지문으로 잠금을 풀고, 맥북 krill 창에서만 되던 기기·접속 관리를 모두 한다.

**Architecture:** 맥 창의 관리 API를 외부 포트에도 그대로 붙이고, 그 앞에 잠금 검사 하나를 둔다. 잠금을 풀면 서버가 10분짜리 잠금 해제 토큰을 주고, 화면은 머리글로 보낸다. 화면은 관리 요청이 `locked`로 거절되면 잠금 창을 띄운 뒤 같은 요청을 다시 보내므로, 맥의 관리 화면을 고치지 않고 재사용한다.

**Tech Stack:** TypeScript, Hono, node:crypto(scrypt, WebAuthn 서명 검증), React 19, vitest, Playwright(가상 인증기)

**Spec:** [원격 동등화 설계](../specs/2026-12-20-krill-remote-parity-design.md) 2, 7, 8(R2), 9절

## Global Constraints

- PIN은 숫자 6–12자리. 맥 창에서만 정하고 바꾸고 없앤다. 서버에는 scrypt 해시와 소금만 둔다.
- 한 기기에서 PIN을 5번 틀리면 그 기기의 PIN을 잠근다. 앱을 다시 켜도 잠겨 있고, 맥 창에서만 푼다.
- 잠금 해제는 그 기기에서 10분. 쓰더라도 늘어나지 않는다. 앱을 끄거나 PIN을 바꾸거나 기기를 해제하면 바로 끝난다.
- PIN이 없으면 원격 관리는 꺼진 상태다. 패스키가 등록돼 있어도 풀리지 않는다.
- 패스키는 PIN으로 잠금을 푼 기기만 등록한다.
- 판단은 서버가 한다. 화면에서 단추를 숨기는 것으로 대신하지 않는다.
- PIN, 잠금 해제 토큰, 페어링 코드, 터널 토큰을 로그와 오류 메시지에 남기지 않는다.
- 새 실행 의존성을 넣지 않는다(`access-jwt.ts`, `web-push.ts`처럼 `node:crypto`로 한다).
- 새 터치 대상은 44px 이상. 문구는 `ko.ts`와 `en.ts`에 모두 둔다. 코드 주석은 한국어.
- 커밋 전 `pnpm check` 통과. 커밋 형식은 `영역(범위): 한국어 요약`.

## 잠그는 것

| 잠금 뒤에 여는 것(외부 포트) | 맥 창에만 두는 것 |
| --- | --- |
| 기기 추가·삭제: `POST /hosts`, `POST /hosts/local`, `DELETE /hosts/:id` | PIN 정하기·바꾸기·없애기 |
| 폰 접속과 등록 기기: `/remote`, `/remote/code`, `/devices`, `/devices/:id` | 잠긴 PIN 풀기 |
| Cloudflare: `/remote/cloudflare` | |
| 데몬: `/hosts/:id/daemon`, `/hosts/:id/daemon/update` | |
| 다른 기기의 명령: `/cli-devices`, `/hosts/:id/cli` | |

조회도 함께 잠근다. 내 브라우저 탭은 R3에서 같은 잠금을 쓴다.

## Review Focus

1. 관리 화면을 보다가 10분이 지남: 2초마다 묻는 요청이 잠금 창을 되풀이해 띄우지 않아야 하고, 사용자가 누른 동작은 잠금을 푼 뒤 이어져야 한다. → Task 3
2. Tailscale로 붙은 폰에서 Tailscale 접속을 끔: 한 번 더 묻고, 응답을 받은 뒤에 끊겨야 한다. 응답 없이 끊겨 실패처럼 보이면 안 된다. → Task 2
3. 같은 폰을 Tailscale 주소와 Cloudflare 주소로 씀: 패스키는 주소마다 따로다. 등록하지 않은 주소에서는 Face ID 단추 대신 PIN을 보여야 한다. → Task 5, 6
4. PIN을 동시에 여러 번 보냄: 5번 제한을 넘겨 시험할 수 없어야 한다. → Task 1
5. 앞으로 관리 API를 새로 더함: 잠금을 빠뜨리면 시험이 실패해야 한다. → Task 2

## 파일

| 파일 | 맡는 일 |
| --- | --- |
| `packages/protocol/src/admin-lock.ts`(새로) | 잠금 요청·응답 타입 |
| `packages/server/src/admin-lock.ts`(새로) | PIN, 실패 횟수, 잠금 해제 토큰, 기기별 패스키 |
| `packages/server/src/admin-lock-routes.ts`(새로) | 맥 창용·기기용 잠금 API, 관리 요청 검사 |
| `packages/server/src/passkey.ts`(새로) | 패스키 등록·확인 응답 검증(순수 함수) |
| `packages/server/src/external.ts` | 외부 포트에 관리 API를 붙이고, 자기 접속을 끊는 요청을 가려냄 |
| `apps/web/src/admin/unlock.ts`(새로) | 잠금 해제 토큰 보관, 잠금 창 요청을 하나로 모음 |
| `apps/web/src/admin/UnlockSheet.tsx`(새로) | 잠금 창(Face ID·지문, PIN) |
| `apps/web/src/admin/AdminLockSection.tsx`(새로) | 맥 창의 PIN 설정과 기기별 잠금 풀기 |
| `apps/web/src/admin/passkey.ts`(새로) | 브라우저 패스키 호출과 base64url 변환 |
| `apps/web/src/chrome/RemotePanel.tsx`(새로) | `RemoteDialog`의 본문(폰과 함께 씀) |
| `apps/web/src/settings/DaemonsPanel.tsx`(새로) | `SettingsDialog`의 기기 목록(폰과 함께 씀) |
| `apps/web/src/mobile/AdminScreen.tsx`(새로) | 폰의 관리 전체 화면 |

---

### Task 1: PIN과 잠금 해제(서버)

**Files:** Create `packages/protocol/src/admin-lock.ts`, `packages/server/src/admin-lock.ts`, `packages/server/test/admin-lock.test.ts` · Modify `packages/protocol/src/{index,errors}.ts`

**Interfaces (Produces):**

```ts
// protocol
export const AdminPin = z.object({ pin: z.string().regex(/^\d{6,12}$/) }).strict()
export type Unlocked = { token: string; expiresAt: number }
/** 기기 화면이 보는 잠금 상태. passkey는 지금 주소에서 쓸 수 있는 것이 있는지다. */
export type UnlockStatus = { pinSet: boolean; pinLocked: boolean; triesLeft: number; passkey: boolean }
/** 맥 창이 보는 잠금 상태. */
export type AdminLockStatus = { pinSet: boolean; devices: { id: string; pinLocked: boolean; passkeys: number }[] }
// ApiErrorCode에 더함: 'locked' | 'pin_not_set' | 'pin_wrong' | 'pin_locked' | 'passkey_failed' | 'would_disconnect'

// server
export class LockRefused extends Error { readonly code: 'pin_not_set' | 'pin_wrong' | 'pin_locked' | 'passkey_failed' }
export class AdminLock {
  constructor(store: Store, remote: RemoteAccess, now?: () => number)
  setPin(pin: string): Promise<void>
  clearPin(): void
  resetDevice(deviceId: string): void
  status(): AdminLockStatus
  unlockStatus(deviceId: string, rpId?: string): UnlockStatus
  unlockWithPin(deviceId: string, pin: string): Promise<Unlocked>
  isUnlocked(deviceId: string, token: string | undefined): boolean
  lock(deviceId: string): void
}
```

저장: PIN은 `settings`의 `adminPin`(`{ salt, hash }`), 기기별 값은 `docs`의 종류 `device-lock`(`{ fails, passkeys }`). 잠금 해제 토큰은 SHA-256만 메모리에 둔다.

- [ ] **Step 1: 실패하는 시험** `admin-lock.test.ts`

```ts
test('PIN이 맞으면 그 기기에서만 10분 동안 풀린다', async () => {
  await lock.setPin('482913')
  const { token, expiresAt } = await lock.unlockWithPin('d1', '482913')
  expect(expiresAt).toBe(now + 600_000)
  expect(lock.isUnlocked('d1', token)).toBe(true)
  expect(lock.isUnlocked('d2', token)).toBe(false)
  expect(lock.isUnlocked('d1', undefined)).toBe(false)
  now += 600_001
  expect(lock.isUnlocked('d1', token)).toBe(false)
})
test('동시에 보내도 5번 틀리면 잠기고, 다시 켜도 잠겨 있다', async () => {
  await lock.setPin('482913')
  const tries = await Promise.allSettled(Array.from({ length: 20 }, () => lock.unlockWithPin('d1', '000000')))
  const codes = tries.map((t) => (t as PromiseRejectedResult).reason.code)
  expect(codes.filter((c) => c === 'pin_wrong')).toHaveLength(5)
  expect(codes.filter((c) => c === 'pin_locked')).toHaveLength(15)
  const again = new AdminLock(store, remote)
  await expect(again.unlockWithPin('d1', '482913')).rejects.toMatchObject({ code: 'pin_locked' })
  await expect(again.unlockWithPin('d2', '482913')).resolves.toBeDefined()
  again.resetDevice('d1')
  await expect(again.unlockWithPin('d1', '482913')).resolves.toBeDefined()
})
```

같은 파일에 더한다: 맞으면 실패 횟수가 0으로 돌아감, PIN이 없으면 `pin_not_set`, `setPin`·`clearPin`·`remote.revoke('d1')` 뒤 앞 토큰이 거절됨, 해제한 기기의 `device-lock` 문서가 지워짐, DB 어디에도 PIN 원문이 없음.

- [ ] **Step 2: 실패 확인** Run: `cd packages/server && npx vitest run --dir test admin-lock` · Expected: FAIL(`admin-lock.js` 없음)
- [ ] **Step 3: 구현.** scrypt는 비동기로 부르고 `timingSafeEqual`로 비교한다. 해시를 기다리기 **전에** 실패 횟수를 올려 저장하고, 맞으면 0으로 되돌린다(동시 요청 제한).
- [ ] **Step 4: 통과 확인** Run: Step 2와 같음 · Expected: PASS
- [ ] **Step 5: 커밋** `feat(server): 원격 관리용 PIN과 10분 잠금 해제`

### Task 2: 외부 포트에 관리 API 열기(서버)

**Files:** Create `packages/server/src/admin-lock-routes.ts`, `packages/server/test/remote-admin.test.ts` · Modify `packages/server/src/{external,http,index}.ts`, `packages/server/test/external.test.ts`

**Interfaces:**
- Consumes: Task 1의 `AdminLock`
- Produces:

```ts
export const UNLOCK_HEADER = 'x-krill-unlock'   // protocol/admin-lock.ts
export const CUT_HEADER = 'x-krill-cut'         // 값 '1': 접속이 끊겨도 좋다고 확인함
/** 맥 창: GET /api/v1/admin-lock, PUT·DELETE /api/v1/admin-lock/pin, POST /api/v1/admin-lock/devices/:id/reset */
export function mountAdminLockRoutes(app: Hono, lock: AdminLock): void
/** 기기: GET /api/v1/unlock, POST /api/v1/unlock/pin, DELETE /api/v1/unlock */
export function mountUnlockRoutes(app: Hono, lock: AdminLock, deviceOf: (c: Context) => string): void
/** 위 '잠그는 것' 표의 경로. 풀리지 않았으면 403 { code: 'locked' }. */
export function guardAdmin(app: Hono, lock: AdminLock, deviceOf: (c: Context) => string): void
// ApiOptions.admin?: (app: Hono) => void   인증 뒤, 다른 경로보다 먼저 부른다
// ExternalAccess.setAdmin(mount: (app: Hono) => void): void   index.ts가 resume() 전에 부른다
```

- [ ] **Step 1: 실패하는 시험** `remote-admin.test.ts`(`external.test.ts`의 `start`·`pair`를 `helpers.ts`로 옮겨 함께 쓴다)

```ts
test.each([
  ['POST', '/hosts'], ['POST', '/hosts/local'], ['DELETE', '/hosts/h1'],
  ['GET', '/remote'], ['PATCH', '/remote'], ['POST', '/remote/code'], ['GET', '/devices'], ['DELETE', '/devices/x'],
  ['GET', '/remote/cloudflare'], ['PATCH', '/remote/cloudflare'],
  ['PUT', '/hosts/h1/daemon'], ['POST', '/hosts/h1/daemon/update'], ['DELETE', '/hosts/h1/daemon'],
  ['GET', '/cli-devices'], ['POST', '/hosts/h1/cli'], ['PATCH', '/hosts/h1/cli'], ['DELETE', '/hosts/h1/cli'],
])('%s %s는 잠금을 풀어야 된다', async (method, path) => {
  const r = await phone(`/api/v1${path}`, { method })
  expect(r.status).toBe(403)
  expect(await r.json()).toMatchObject({ code: 'locked' })
})
test('맥 창에만 있는 경로를 기기에 열 때는 잠그거나 예외로 적어야 한다', () => {
  // 로컬 앱의 경로 중 외부 앱에서 잠기지 않은 것을 모아, 시험에 적은 목록과 정확히 같은지 본다.
  expect(openOnPhone()).toEqual(PHONE_ROUTES)
})
```

같은 파일에 더한다:
  - 잠금을 푼 폰이 등록 코드를 받아 두 번째 기기를 등록하고, 가짜 데몬을 업데이트한다.
  - 쿠키 없이 해제 토큰만 보내면 401.
  - `PUT /admin-lock/pin`과 `POST /admin-lock/devices/:id/reset`은 푼 폰에서도 404.
  - Tailscale로 붙은 폰이 `PATCH /remote { enabled: false }`를 보내면 409 `would_disconnect`이고 설정은 그대로다. `x-krill-cut: 1`을 붙이면 200 본문을 받은 **뒤** 포트가 닫힌다.
  - 자기 기기 해제, 그리고 Cloudflare로 붙은 폰의 Cloudflare 끄기·호스트·팀·AUD·토큰 변경도 같다. 다른 경로로 붙었으면 묻지 않는다.

- [ ] **Step 2: 실패 확인** Run: `npx vitest run --dir test remote-admin` · Expected: FAIL(지금은 `forbidden`이나 404)
- [ ] **Step 3: 구현.** `external.ts`의 "폰은 기기를 더하거나 지우지 못한다" 차단을 없애고 `guardAdmin`으로 바꾼다. `mountRemoteRoutes`에서 `whoami`를 떼어 로컬에만 둔다. `listen()`에 접속 경로(`'tailscale' | 'cloudflare'`)를 넘겨 끊기는 요청을 가린다. 확인한 요청은 응답이 나간 뒤(`outgoing`의 `finish` 다음 500ms) 적용한다.
- [ ] **Step 4: 통과 확인** Run: `npx vitest run --dir test` · Expected: 모두 PASS. `external.test.ts`의 `/devices` 404 기대는 403 `locked`로 바꾼다(설계가 바뀐 부분).
- [ ] **Step 5: 커밋** `feat(server): 잠금을 푼 폰에서 기기와 접속을 관리하기`

### Task 3: 잠금 창과 태블릿 관리 화면, 맥의 PIN 설정(화면)

**Files:** Create `apps/web/src/admin/{unlock.ts,UnlockSheet.tsx,AdminLockSection.tsx}`, `apps/web/src/chrome/RemotePanel.tsx`, `apps/web/src/settings/DaemonsPanel.tsx`, `apps/web/test/{unlock,admin-lock}.test.tsx` · Modify `apps/web/src/api/{client,mock}.ts`, `src/{App,main}.tsx`, `src/chrome/{RemoteDialog,AddHostDialog,CloudflareSection}.tsx`, `src/settings/{SettingsDialog,CliDevice}.tsx`, `src/i18n/{ko,en}.ts`, `test/{fake-client.ts,settings-dialog.test.tsx,remote-dialog.test.tsx}`

**Interfaces:**
- Consumes: Task 2의 경로와 머리글
- Produces:

```ts
// KrillClient에 더함
adminLock: { status(): Promise<AdminLockStatus>; setPin(pin: string): Promise<void>; clearPin(): Promise<void>; reset(deviceId: string): Promise<void> }
unlock: { status(): Promise<UnlockStatus>; pin(pin: string): Promise<Unlocked>; lock(): Promise<void> }
// admin/unlock.ts
export type UnlockGate = {
  token(): string | undefined
  save(u: Unlocked): void
  /** 잠금 창을 띄우고 풀렸는지 답한다. 이미 떠 있으면 같은 약속을 돌려준다. */
  ask(): Promise<boolean>
  /** 잠금 창 컴포넌트가 열림 상태를 듣는다. */
  subscribe(cb: () => void): () => void
  open(): boolean
  finish(ok: boolean): void
}
export function createUnlockGate(storage: Storage): UnlockGate
// createHttpClient의 opts에 gate?: UnlockGate, confirmCut?: () => Promise<boolean>
```

동작: `call`이 403 `locked`를 받으면 `gate.ask()`를 기다렸다가 한 번만 다시 보낸다. 409 `would_disconnect`를 받으면 `confirmCut()`에 물어 `x-krill-cut`을 붙여 다시 보낸다. 취소하면 원래 오류를 던진다. 되풀이해 묻는 요청(`CliDevice`, `CloudflareSection`)은 `{ quiet: true }`로 보내 잠금 창을 띄우지 않는다. 토큰은 `sessionStorage`에 둔다(iOS가 화면을 다시 읽어도 10분 안이면 유지).

- [ ] **Step 1: 실패하는 시험.** 이름과 확인할 것:
  - `잠긴 요청 두 개가 겹쳐도 창은 하나이고, 풀면 둘 다 이어진다`: `ask` 한 번, fetch 4번, 두 약속 모두 성공
  - `취소하면 locked 오류로 끝나고 다시 묻지 않는다`
  - `quiet 요청은 잠겨도 창을 띄우지 않는다`
  - `지난 토큰은 보내지 않는다`
  - `PIN이 틀리면 남은 횟수를, 잠기면 맥북에서 풀라는 안내를 보인다`
  - `PIN이 없으면 입력 칸 대신 맥북에서 정하라는 안내를 보인다`
  - `맥 창에서 PIN을 두 번 같게 넣어야 저장되고, 잠긴 폰에 풀기 단추가 보인다`
  - `등록한 태블릿의 설정에 기기 추가·데몬·명령·폰 접속이 보인다`(지금의 `local` 조건을 없앤다)
  - `자기 접속을 끊는 동작은 "맥북에서만 다시 켤 수 있어요"를 보이고 한 번 더 묻는다`
- [ ] **Step 2: 실패 확인** Run: `cd apps/web && npx vitest run --dir test unlock admin-lock settings-dialog remote-dialog` · Expected: FAIL
- [ ] **Step 3: 구현.** `RemoteDialog`와 `SettingsDialog`의 본문을 `RemotePanel`·`DaemonsPanel`로 옮긴다(동작은 그대로). PIN 칸은 `inputMode="numeric"`, `autoComplete="off"`, 글자를 가린다. `AdminLockSection`은 맥 창의 `RemotePanel`에만 둔다.
- [ ] **Step 4: 통과 확인** Run: `npx vitest run --dir test` · Expected: 모두 PASS
- [ ] **Step 5: 커밋** `feat(web): 태블릿에서 잠금을 풀고 기기와 접속을 관리하기`

### Task 4: 폰의 관리 화면

**Files:** Create `apps/web/src/mobile/AdminScreen.tsx`, `apps/web/test/mobile-admin.test.tsx`, `apps/web/e2e/admin-mock.spec.ts` · Modify `apps/web/src/mobile/{SettingsScreen,MobileApp}.tsx`, `src/chrome/{AddHostDialog,RemotePanel}.tsx`, `src/settings/{DaemonsPanel,DaemonLink,CliDevice}.tsx`, `src/i18n/{ko,en}.ts`

**Interfaces:** Consumes `RemotePanel`, `DaemonsPanel`, 잠금 창 · Produces `AdminScreen({ store, kind: 'hosts' | 'remote', onBack })`

```text
설정                         기기 관리
┌──────────────────────┐    ┌──────────────────────┐
│ ‹ 설정               │    │ ‹ 기기 관리           │
│ 관리                 │    │ 이 컴퓨터 · …  ● 실행 │
│ 기기 관리          › │ →  │ Mac mini    ● 연결됨  │
│ 폰 접속            › │    │ [업데이트] [연결 끊기] │
│ 일반 …               │    │ [기기 추가]           │
└──────────────────────┘    └──────────────────────┘
```

- [ ] **Step 1: 실패하는 시험.** 단위: 설정의 `기기 관리`·`폰 접속` 줄이 각 화면을 열고 뒤로 가면 설정으로 돌아온다. 화면 시험(`?mock=1&device=1`, 폭 390·820): 잠금 창에서 PIN을 넣고 기기를 추가하고 데몬을 업데이트한다. 가로 넘침이 없고(`scrollWidth <= innerWidth`) 단추 높이가 44px 이상이다. 자판 높이(`keyboard-inset`)만큼 줄어도 PIN 칸과 확인 단추가 보인다.
- [ ] **Step 2: 실패 확인** Run: `KRILL_E2E_PORT=48900 npx playwright test admin-mock` · Expected: FAIL
- [ ] **Step 3: 구현.** 고정 폭 460·520은 `min(…, 100%)`로 바꾼다. 단추 크기는 R1의 `data-touch` 방식으로 키운다.
- [ ] **Step 4: 통과 확인** Run: `npx vitest run --dir test`와 `KRILL_E2E_PORT=48900 npx playwright test mock` · Expected: 모두 PASS(390·1440의 기존 좌표 시험 포함)
- [ ] **Step 5: 커밋** `feat(web): 폰에서 기기와 접속을 관리하기`

여기까지가 PIN만으로 쓸 수 있는 첫 묶음이다.

### Task 5: 패스키 검증(서버)

**Files:** Create `packages/server/src/passkey.ts`, `packages/server/test/{passkey.test.ts,passkey-fixture.ts}` · Modify `packages/protocol/src/admin-lock.ts`, `packages/server/src/{admin-lock,admin-lock-routes,external}.ts`

**Interfaces (Produces):**

```ts
// protocol. 값은 모두 base64url
export type PasskeyOptions = { challenge: string; rpId: string; ids: string[] }
export const PasskeyCreated = z.object({ id, clientData, authData, publicKey: z.string(), alg: z.union([z.literal(-7), z.literal(-257)]) }).strict()
export const PasskeyAssertion = z.object({ id, clientData, authData, signature: z.string() }).strict()
// server
export type Passkey = { id: string; publicKey: string; rpId: string; counter: number }
export type Expected = { challenge: string; origin: string; rpId: string }
export function verifyCreated(r: PasskeyCreated, want: Expected): Passkey            // 틀리면 LockRefused('passkey_failed')
export function verifyAssertion(r: PasskeyAssertion, key: Passkey, want: Expected): number  // 새 counter
```

경로: `POST /api/v1/unlock/passkey/options`, `POST /api/v1/unlock/passkey`(→ `Unlocked`), 잠금을 푼 뒤에만 `POST /api/v1/unlock/passkey/register/options`, `POST /api/v1/unlock/passkey/register`.

검사 순서: `type`(`webauthn.create`·`webauthn.get`), 질문값(기기마다 하나, 5분, 한 번만), `origin`, `crossOrigin`이 참이 아님, `rpIdHash`, 사용자 있음(0x01)과 **사용자 확인(0x04)**, 등록은 `authData` 속 자격 증명 id가 `id`와 같음, 확인은 `authData || SHA-256(clientData)`의 서명, counter가 둘 다 0이 아니면 커져야 함. 출처는 요청 머리글이 그 리스너의 허용 출처에 있을 때만 쓰고, `rpId`는 그 호스트 이름이다.

- [ ] **Step 1: 실패하는 시험.** `passkey-fixture.ts`는 `generateKeyPairSync`로 ES256·RS256 인증기를 흉내 낸다. 맞는 응답이 통과하는지, 위 검사를 하나씩 어긴 응답이 각각 `passkey_failed`인지 `test.each`로 본다. 경로 시험: 같은 응답을 두 번 보내면 두 번째는 거절, 다른 기기의 패스키는 거절, PIN을 없애면 거절, 잠긴 기기의 등록은 `locked`, 다른 `rpId`의 패스키는 `options.ids`에 없음, PIN이 잠긴 기기도 패스키로는 풀림.
- [ ] **Step 2: 실패 확인** Run: `npx vitest run --dir test passkey` · Expected: FAIL
- [ ] **Step 3: 구현.** 공개키는 브라우저가 주는 SPKI를 `createPublicKey`로 읽는다(CBOR 해석 없음).
- [ ] **Step 4: 통과 확인** Run: `npx vitest run --dir test` · Expected: 모두 PASS
- [ ] **Step 5: 커밋** `feat(server): 패스키로 원격 관리 잠금 풀기`

### Task 6: Face ID·지문(화면)

**Files:** Create `apps/web/src/admin/passkey.ts`, `apps/web/test/passkey.test.tsx`, `apps/web/e2e/passkey.spec.ts` · Modify `src/admin/UnlockSheet.tsx`, `src/api/{client,mock}.ts`, `src/i18n/{ko,en}.ts`

**Interfaces (Produces):**

```ts
/** 이 화면에서 기기 자체 인증(Face ID·지문·Windows Hello)을 쓸 수 있는지. */
export function canUsePasskey(): Promise<boolean>
export function createPasskey(o: PasskeyOptions, deviceName: string): Promise<PasskeyCreated>
export function getPasskey(o: PasskeyOptions): Promise<PasskeyAssertion>
```

등록 조건은 `authenticatorAttachment: 'platform'`, `userVerification: 'required'`, `attestation: 'none'`이다. 잠금 창은 이 주소의 패스키가 있으면 `Face ID·지문으로 풀기`를 먼저 보이고 PIN을 아래에 둔다. PIN으로 푼 뒤 쓸 수 있고 등록한 것이 없으면 `다음부터 Face ID·지문으로 풀기`를 한 번 권한다.

- [ ] **Step 1: 실패하는 시험.** 단위: 지원하지 않으면 PIN만 보임, 사용자가 취소하면(`NotAllowedError`) 오류 대신 PIN 칸으로 돌아감, 권유를 거절하면 그 기기에서 다시 권하지 않음. 실제 흐름(`passkey.spec.ts`): 가짜 orca를 쓴 실제 krill 서버를 `http://localhost`로 열고 Chromium 가상 인증기(`WebAuthn.addVirtualAuthenticator`, `internal`, `hasUserVerification: true`)로 PIN 풀기 → 등록 → 다시 잠금 → 패스키로 풀기까지 본다.
- [ ] **Step 2: 실패 확인** Run: `npx vitest run --dir test passkey` · Expected: FAIL
- [ ] **Step 3: 구현.** Safari는 누름 직후의 호출만 받을 수 있으므로, 질문값은 창을 열 때 미리 받아 두고 단추를 누르면 바로 `navigator.credentials`를 부른다.
- [ ] **Step 4: 통과 확인** Run: `npx vitest run --dir test`와 `KRILL_E2E_PORT=48900 npx playwright test passkey admin-mock` · Expected: PASS
- [ ] **Step 5: 커밋** `feat(web): Face ID와 지문으로 원격 관리 잠금 풀기`

### Task 7: 확인과 문서

**Files:** Create `docs/analysis/40-remote-parity-r2.md`(번호가 쓰였으면 다음 번호) · Modify `docs/analysis/README.md`

- [ ] **Step 1:** `pnpm check`와 화면 시험 전체를 돌린다. Expected: 모두 PASS.
- [ ] **Step 2:** iPhone·iPad 시뮬레이터의 Safari에서 시험용 krill 서버로 PIN 풀기, 기기 관리, 폰 접속 화면과 자판 가림을 본다. 시뮬레이터에서 패스키가 되면 함께 보고, 안 되면 안 된다고 적는다.
- [ ] **Step 3:** 최종 검토(새 눈으로 전체 변경을 한 번). 잠금을 우회하는 길을 특히 본다.
- [ ] **Step 4:** 결과와 확인하지 못한 것을 문서에 적고 커밋한다. `docs(analysis): 원격 동등화 R2 결과`
- [ ] **Step 5:** 사용자에게 병합과 설치를 묻는다. 설치 뒤 사용자가 실제 iPhone·iPad의 홈 화면 앱에서 Face ID를 등록해 잠금을 풀고, 새 기기를 추가하고, 데몬을 업데이트하면 R2가 끝난다.

## 남는 위험

- 실제 iPhone·iPad의 홈 화면 앱에서 패스키가 되는지는 아직 확인하지 못했다. 안 되더라도 PIN으로 모든 관리를 할 수 있다.
- 추가 잠금은 잃어버린 폰을 완전히 막지 못한다(설계 7절의 한계). 폰을 잃어버리면 맥북에서 해제한다.
