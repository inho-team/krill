# krill remote parity R2 (additional lock and remote management) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unlock with a PIN, Face ID or fingerprint on phones and tablets, and do all the device and access management that so far worked only in the krill window on the local Mac.

**Architecture:** The management API of the Mac window is attached to the external port as is, with one lock check in front. On unlocking, the server gives an unlock token lasting 10 minutes, and the screen sends it as a header. When a management request is refused with `locked`, the screen opens the lock sheet and then sends the same request again, so the Mac's management screens are reused without changes.

**Tech Stack:** TypeScript, Hono, node:crypto (scrypt, WebAuthn signature verification), React 19, vitest, Playwright (virtual authenticator)

**Spec:** [remote parity design](../specs/2026-12-20-krill-remote-parity-design.md) sections 2, 7, 8 (R2), 9

## Global Constraints

- The PIN is 6–12 digits. It is set, changed and removed only in the Mac window. The server keeps only a scrypt hash and salt.
- 5 wrong PINs on one device lock the PIN of that device. It stays locked after the app restarts and is released only in the Mac window.
- Unlocking lasts 10 minutes on that device. Use does not extend it. It ends at once when the app quits, the PIN changes or the device is revoked.
- Without a PIN, remote management is off. It does not unlock even if a passkey is registered.
- A passkey can be registered only by a device that unlocked with the PIN.
- The server decides. Hiding buttons on screen is not a substitute.
- PINs, unlock tokens, pairing codes and tunnel tokens are not left in logs or error messages.
- Add no new runtime dependencies (done with `node:crypto`, like `access-jwt.ts` and `web-push.ts`).
- New touch targets are at least 44px. Texts go in both `ko.ts` and `en.ts`. Code comments in Korean.
- `pnpm check` passes before committing. Commit format `area(scope): Korean summary`.

## What is locked

| Opened behind the lock (external port) | Only in the Mac window |
| --- | --- |
| Adding and deleting devices: `POST /hosts`, `POST /hosts/local`, `DELETE /hosts/:id` | Setting, changing and removing the PIN |
| Phone access and registered devices: `/remote`, `/remote/code`, `/devices`, `/devices/:id` | Releasing a locked PIN |
| Cloudflare: `/remote/cloudflare` | |
| Daemons: `/hosts/:id/daemon`, `/hosts/:id/daemon/update` | |
| Commands of other devices: `/cli-devices`, `/hosts/:id/cli` | |

Reading is locked too. My browser tabs use the same lock in R3.

## Review Focus

1. 10 minutes pass while viewing a management screen: requests that poll every 2 seconds must not keep opening the lock sheet, and an action the user pressed must continue after unlocking. → Task 3
2. Tailscale access is turned off from a phone attached over Tailscale: it must ask once more and drop only after the response is received. It must not drop without a response and look like a failure. → Task 2
3. The same phone is used through a Tailscale address and a Cloudflare address: passkeys are separate per address. At an address without one, the PIN must show instead of the Face ID button. → Tasks 5, 6
4. The PIN is sent many times at once: it must not be possible to try beyond the limit of 5. → Task 1
5. A management API is newly added in the future: a test must fail if the lock is forgotten. → Task 2

## Files

| File | Responsibility |
| --- | --- |
| `packages/protocol/src/admin-lock.ts` (new) | Lock request and response types |
| `packages/server/src/admin-lock.ts` (new) | PIN, number of failures, unlock tokens, passkeys per device |
| `packages/server/src/admin-lock-routes.ts` (new) | Lock API for the Mac window and for devices, check of management requests |
| `packages/server/src/passkey.ts` (new) | Verifying passkey registration and assertion responses (pure functions) |
| `packages/server/src/external.ts` | Attaches the management API to the external port and picks out requests that cut their own connection |
| `apps/web/src/admin/unlock.ts` (new) | Keeps the unlock token and gathers lock sheet requests into one |
| `apps/web/src/admin/UnlockSheet.tsx` (new) | Lock sheet (Face ID or fingerprint, PIN) |
| `apps/web/src/admin/AdminLockSection.tsx` (new) | PIN settings in the Mac window and releasing the lock per device |
| `apps/web/src/admin/passkey.ts` (new) | Browser passkey calls and base64url conversion |
| `apps/web/src/chrome/RemotePanel.tsx` (new) | Body of `RemoteDialog` (shared with the phone) |
| `apps/web/src/settings/DaemonsPanel.tsx` (new) | Device list of `SettingsDialog` (shared with the phone) |
| `apps/web/src/mobile/AdminScreen.tsx` (new) | Full-screen management on the phone |

---

### Task 1: PIN and unlocking (server)

**Files:** Create `packages/protocol/src/admin-lock.ts`, `packages/server/src/admin-lock.ts`, `packages/server/test/admin-lock.test.ts` · Modify `packages/protocol/src/{index,errors}.ts`

**Interfaces (Produces):**

```ts
// protocol
export const AdminPin = z.object({ pin: z.string().regex(/^\d{6,12}$/) }).strict()
export type Unlocked = { token: string; expiresAt: number }
/** The lock state seen by a device screen. passkey is whether there is one usable at the current address. */
export type UnlockStatus = { pinSet: boolean; pinLocked: boolean; triesLeft: number; passkey: boolean }
/** The lock state seen by the Mac window. */
export type AdminLockStatus = { pinSet: boolean; devices: { id: string; pinLocked: boolean; passkeys: number }[] }
// Added to ApiErrorCode: 'locked' | 'pin_not_set' | 'pin_wrong' | 'pin_locked' | 'passkey_failed' | 'would_disconnect'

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

Storage: the PIN is `adminPin` (`{ salt, hash }`) in `settings`, and values per device are the kind `device-lock` (`{ fails, passkeys }`) in `docs`. Unlock tokens are kept only as SHA-256 in memory.

- [ ] **Step 1: Failing tests** `admin-lock.test.ts`

```ts
test('the right PIN unlocks only that device for 10 minutes', async () => {
  await lock.setPin('482913')
  const { token, expiresAt } = await lock.unlockWithPin('d1', '482913')
  expect(expiresAt).toBe(now + 600_000)
  expect(lock.isUnlocked('d1', token)).toBe(true)
  expect(lock.isUnlocked('d2', token)).toBe(false)
  expect(lock.isUnlocked('d1', undefined)).toBe(false)
  now += 600_001
  expect(lock.isUnlocked('d1', token)).toBe(false)
})
test('locks after 5 wrong tries even when sent at once, and stays locked after a restart', async () => {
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

Added to the same file: a right PIN returns the number of failures to 0, `pin_not_set` without a PIN, earlier tokens are refused after `setPin`, `clearPin` and `remote.revoke('d1')`, the `device-lock` document of a revoked device is deleted, the original PIN is nowhere in the DB.

- [ ] **Step 2: Confirm it fails** Run: `cd packages/server && npx vitest run --dir test admin-lock` · Expected: FAIL (no `admin-lock.js`)
- [ ] **Step 3: Implement.** scrypt is called asynchronously and compared with `timingSafeEqual`. The number of failures is raised and stored **before** waiting for the hash, and returned to 0 if right (limits simultaneous requests).
- [ ] **Step 4: Confirm it passes** Run: same as Step 2 · Expected: PASS
- [ ] **Step 5: Commit** `feat(server): PIN for remote management and a 10-minute unlock`

### Task 2: Opening the management API on the external port (server)

**Files:** Create `packages/server/src/admin-lock-routes.ts`, `packages/server/test/remote-admin.test.ts` · Modify `packages/server/src/{external,http,index}.ts`, `packages/server/test/external.test.ts`

**Interfaces:**
- Consumes: `AdminLock` of Task 1
- Produces:

```ts
export const UNLOCK_HEADER = 'x-krill-unlock'   // protocol/admin-lock.ts
export const CUT_HEADER = 'x-krill-cut'         // value '1': confirmed that the connection may drop
/** Mac window: GET /api/v1/admin-lock, PUT and DELETE /api/v1/admin-lock/pin, POST /api/v1/admin-lock/devices/:id/reset */
export function mountAdminLockRoutes(app: Hono, lock: AdminLock): void
/** Device: GET /api/v1/unlock, POST /api/v1/unlock/pin, DELETE /api/v1/unlock */
export function mountUnlockRoutes(app: Hono, lock: AdminLock, deviceOf: (c: Context) => string): void
/** Routes of the 'What is locked' table above. 403 { code: 'locked' } if not unlocked. */
export function guardAdmin(app: Hono, lock: AdminLock, deviceOf: (c: Context) => string): void
// ApiOptions.admin?: (app: Hono) => void   called after authentication and before other routes
// ExternalAccess.setAdmin(mount: (app: Hono) => void): void   index.ts calls it before resume()
```

- [ ] **Step 1: Failing tests** `remote-admin.test.ts` (`start` and `pair` of `external.test.ts` move to `helpers.ts` and are shared)

```ts
test.each([
  ['POST', '/hosts'], ['POST', '/hosts/local'], ['DELETE', '/hosts/h1'],
  ['GET', '/remote'], ['PATCH', '/remote'], ['POST', '/remote/code'], ['GET', '/devices'], ['DELETE', '/devices/x'],
  ['GET', '/remote/cloudflare'], ['PATCH', '/remote/cloudflare'],
  ['PUT', '/hosts/h1/daemon'], ['POST', '/hosts/h1/daemon/update'], ['DELETE', '/hosts/h1/daemon'],
  ['GET', '/cli-devices'], ['POST', '/hosts/h1/cli'], ['PATCH', '/hosts/h1/cli'], ['DELETE', '/hosts/h1/cli'],
])('%s %s needs unlocking', async (method, path) => {
  const r = await phone(`/api/v1${path}`, { method })
  expect(r.status).toBe(403)
  expect(await r.json()).toMatchObject({ code: 'locked' })
})
test('opening a Mac-window-only route to devices requires locking it or listing it as an exception', () => {
  // Collects the routes of the local app that are not locked in the external app and checks that they exactly equal the list in the test.
  expect(openOnPhone()).toEqual(PHONE_ROUTES)
})
```

Added to the same file:
  - An unlocked phone gets a registration code, registers a second device and updates a fake daemon.
  - 401 if only the unlock token is sent, without the cookie.
  - `PUT /admin-lock/pin` and `POST /admin-lock/devices/:id/reset` are 404 even from an unlocked phone.
  - If a phone attached over Tailscale sends `PATCH /remote { enabled: false }`, it is 409 `would_disconnect` and the setting is unchanged. With `x-krill-cut: 1`, the port closes **after** the 200 body is received.
  - The same for revoking its own device, and for turning off Cloudflare or changing the Cloudflare host, team, AUD or token from a phone attached over Cloudflare. It is not asked if attached another way.

- [ ] **Step 2: Confirm it fails** Run: `npx vitest run --dir test remote-admin` · Expected: FAIL (now `forbidden` or 404)
- [ ] **Step 3: Implement.** Remove the block "phones cannot add or delete devices" from `external.ts` and replace it with `guardAdmin`. Take `whoami` out of `mountRemoteRoutes` and keep it only locally. Pass the access path (`'tailscale' | 'cloudflare'`) to `listen()` to pick out requests that would disconnect. A confirmed request is applied after the response has gone out (500ms after `finish` of `outgoing`).
- [ ] **Step 4: Confirm it passes** Run: `npx vitest run --dir test` · Expected: all PASS. The expected 404 of `/devices` in `external.test.ts` changes to 403 `locked` (a part where the design changed).
- [ ] **Step 5: Commit** `feat(server): manage devices and access from an unlocked phone`

### Task 3: Lock sheet, tablet management screens and the Mac's PIN settings (screen)

**Files:** Create `apps/web/src/admin/{unlock.ts,UnlockSheet.tsx,AdminLockSection.tsx}`, `apps/web/src/chrome/RemotePanel.tsx`, `apps/web/src/settings/DaemonsPanel.tsx`, `apps/web/test/{unlock,admin-lock}.test.tsx` · Modify `apps/web/src/api/{client,mock}.ts`, `src/{App,main}.tsx`, `src/chrome/{RemoteDialog,AddHostDialog,CloudflareSection}.tsx`, `src/settings/{SettingsDialog,CliDevice}.tsx`, `src/i18n/{ko,en}.ts`, `test/{fake-client.ts,settings-dialog.test.tsx,remote-dialog.test.tsx}`

**Interfaces:**
- Consumes: routes and headers of Task 2
- Produces:

```ts
// Added to KrillClient
adminLock: { status(): Promise<AdminLockStatus>; setPin(pin: string): Promise<void>; clearPin(): Promise<void>; reset(deviceId: string): Promise<void> }
unlock: { status(): Promise<UnlockStatus>; pin(pin: string): Promise<Unlocked>; lock(): Promise<void> }
// admin/unlock.ts
export type UnlockGate = {
  token(): string | undefined
  save(u: Unlocked): void
  /** Opens the lock sheet and answers whether it was unlocked. Returns the same promise if already open. */
  ask(): Promise<boolean>
  /** The lock sheet component listens to whether it is open. */
  subscribe(cb: () => void): () => void
  open(): boolean
  finish(ok: boolean): void
}
export function createUnlockGate(storage: Storage): UnlockGate
// gate?: UnlockGate, confirmCut?: () => Promise<boolean> in opts of createHttpClient
```

Behavior: when `call` gets 403 `locked`, it waits for `gate.ask()` and sends again only once. On 409 `would_disconnect` it asks `confirmCut()` and sends again with `x-krill-cut`. On cancel it throws the original error. Polling requests (`CliDevice`, `CloudflareSection`) are sent with `{ quiet: true }` so that the lock sheet does not open. The token is kept in `sessionStorage` (it stays within 10 minutes even if iOS reloads the screen).

- [ ] **Step 1: Failing tests.** Names and what to check:
  - `with two locked requests at once there is one sheet, and unlocking continues both`: `ask` once, fetch 4 times, both promises succeed
  - `cancelling ends with the locked error and does not ask again`
  - `quiet requests do not open the sheet even when locked`
  - `an expired token is not sent`
  - `a wrong PIN shows the attempts left, and a locked one tells to unlock it on the local Mac`
  - `without a PIN, tells to set it on the local Mac instead of showing the input`
  - `in the Mac window the PIN must be entered the same twice to be saved, and a locked phone has an unlock button`
  - `the settings of a registered tablet show adding devices, daemons, commands and phone access` (removes the current `local` condition)
  - `an action that cuts its own connection shows "You can only turn it back on from your Mac" and asks once more`
- [ ] **Step 2: Confirm it fails** Run: `cd apps/web && npx vitest run --dir test unlock admin-lock settings-dialog remote-dialog` · Expected: FAIL
- [ ] **Step 3: Implement.** Move the bodies of `RemoteDialog` and `SettingsDialog` to `RemotePanel` and `DaemonsPanel` (same behavior). The PIN field has `inputMode="numeric"` and `autoComplete="off"` and hides the characters. `AdminLockSection` is only in the `RemotePanel` of the Mac window.
- [ ] **Step 4: Confirm it passes** Run: `npx vitest run --dir test` · Expected: all PASS
- [ ] **Step 5: Commit** `feat(web): unlock and manage devices and access on a tablet`

### Task 4: Management screens on the phone

**Files:** Create `apps/web/src/mobile/AdminScreen.tsx`, `apps/web/test/mobile-admin.test.tsx`, `apps/web/e2e/admin-mock.spec.ts` · Modify `apps/web/src/mobile/{SettingsScreen,MobileApp}.tsx`, `src/chrome/{AddHostDialog,RemotePanel}.tsx`, `src/settings/{DaemonsPanel,DaemonLink,CliDevice}.tsx`, `src/i18n/{ko,en}.ts`

**Interfaces:** Consumes `RemotePanel`, `DaemonsPanel`, the lock sheet · Produces `AdminScreen({ store, kind: 'hosts' | 'remote', onBack })`

```text
Settings                     Manage devices
┌──────────────────────┐    ┌──────────────────────┐
│ ‹ Settings           │    │ ‹ Manage devices      │
│ Management           │    │ This computer ● on    │
│ Manage devices     › │ →  │ Other Mac ● connected │
│ Phone access       › │    │ [Update] [Disconnect] │
│ General …            │    │ [Add device]          │
└──────────────────────┘    └──────────────────────┘
```

- [ ] **Step 1: Failing tests.** Unit: the `Manage devices` and `Phone access` rows in settings open their screens, and going back returns to settings. Screen tests (`?mock=1&device=1`, widths 390 and 820): enter the PIN in the lock sheet, add a device and update a daemon. No horizontal overflow (`scrollWidth <= innerWidth`) and button heights of at least 44px. The PIN field and confirm button show even when shrunk by the keyboard height (`keyboard-inset`).
- [ ] **Step 2: Confirm it fails** Run: `KRILL_E2E_PORT=48900 npx playwright test admin-mock` · Expected: FAIL
- [ ] **Step 3: Implement.** Fixed widths 460 and 520 change to `min(…, 100%)`. Button sizes grow the way of R1's `data-touch`.
- [ ] **Step 4: Confirm it passes** Run: `npx vitest run --dir test` and `KRILL_E2E_PORT=48900 npx playwright test mock` · Expected: all PASS (including the existing coordinate tests at 390 and 1440)
- [ ] **Step 5: Commit** `feat(web): manage devices and access on the phone`

Up to here is the first bundle that can be used with the PIN alone.

### Task 5: Passkey verification (server)

**Files:** Create `packages/server/src/passkey.ts`, `packages/server/test/{passkey.test.ts,passkey-fixture.ts}` · Modify `packages/protocol/src/admin-lock.ts`, `packages/server/src/{admin-lock,admin-lock-routes,external}.ts`

**Interfaces (Produces):**

```ts
// protocol. All values are base64url
export type PasskeyOptions = { challenge: string; rpId: string; ids: string[] }
export const PasskeyCreated = z.object({ id, clientData, authData, publicKey: z.string(), alg: z.union([z.literal(-7), z.literal(-257)]) }).strict()
export const PasskeyAssertion = z.object({ id, clientData, authData, signature: z.string() }).strict()
// server
export type Passkey = { id: string; publicKey: string; rpId: string; counter: number }
export type Expected = { challenge: string; origin: string; rpId: string }
export function verifyCreated(r: PasskeyCreated, want: Expected): Passkey            // LockRefused('passkey_failed') if wrong
export function verifyAssertion(r: PasskeyAssertion, key: Passkey, want: Expected): number  // the new counter
```

Routes: `POST /api/v1/unlock/passkey/options`, `POST /api/v1/unlock/passkey` (→ `Unlocked`), and only after unlocking `POST /api/v1/unlock/passkey/register/options`, `POST /api/v1/unlock/passkey/register`.

Order of checks: `type` (`webauthn.create` or `webauthn.get`), the challenge (one per device, 5 minutes, only once), `origin`, `crossOrigin` not true, `rpIdHash`, user present (0x01) and **user verified (0x04)**, for registration the credential id inside `authData` equals `id`, for assertion the signature of `authData || SHA-256(clientData)`, and the counter must grow unless both are 0. The origin is used only when the request header is among the allowed origins of that listener, and `rpId` is its host name.

- [ ] **Step 1: Failing tests.** `passkey-fixture.ts` imitates ES256 and RS256 authenticators with `generateKeyPairSync`. `test.each` checks that a right response passes and that responses breaking each check above are each `passkey_failed`. Route tests: sending the same response twice refuses the second, a passkey of another device is refused, refused after the PIN is removed, registration from a locked device is `locked`, a passkey of another `rpId` is not in `options.ids`, and a device whose PIN is locked can still unlock with a passkey.
- [ ] **Step 2: Confirm it fails** Run: `npx vitest run --dir test passkey` · Expected: FAIL
- [ ] **Step 3: Implement.** The public key is the SPKI given by the browser, read with `createPublicKey` (no CBOR parsing).
- [ ] **Step 4: Confirm it passes** Run: `npx vitest run --dir test` · Expected: all PASS
- [ ] **Step 5: Commit** `feat(server): unlock remote management with a passkey`

### Task 6: Face ID and fingerprint (screen)

**Files:** Create `apps/web/src/admin/passkey.ts`, `apps/web/test/passkey.test.tsx`, `apps/web/e2e/passkey.spec.ts` · Modify `src/admin/UnlockSheet.tsx`, `src/api/{client,mock}.ts`, `src/i18n/{ko,en}.ts`

**Interfaces (Produces):**

```ts
/** Whether the device's own authentication (Face ID, fingerprint, Windows Hello) can be used on this screen. */
export function canUsePasskey(): Promise<boolean>
export function createPasskey(o: PasskeyOptions, deviceName: string): Promise<PasskeyCreated>
export function getPasskey(o: PasskeyOptions): Promise<PasskeyAssertion>
```

The registration conditions are `authenticatorAttachment: 'platform'`, `userVerification: 'required'` and `attestation: 'none'`. If there is a passkey for this address, the lock sheet shows `Unlock with Face ID or fingerprint` first and puts the PIN below. After unlocking with the PIN, if it is usable and nothing is registered, it suggests `Use Face ID or fingerprint next time` once.

- [ ] **Step 1: Failing tests.** Unit: only the PIN shows if unsupported, returns to the PIN field instead of an error when the user cancels (`NotAllowedError`), and after declining the suggestion it is not suggested again on that device. Real flow (`passkey.spec.ts`): open a real krill server with a fake orca at `http://localhost` and, with Chromium's virtual authenticator (`WebAuthn.addVirtualAuthenticator`, `internal`, `hasUserVerification: true`), go through unlocking with the PIN → registering → locking again → unlocking with the passkey.
- [ ] **Step 2: Confirm it fails** Run: `npx vitest run --dir test passkey` · Expected: FAIL
- [ ] **Step 3: Implement.** Safari may accept only calls made right after a press, so the challenge is fetched in advance when the sheet opens, and pressing the button calls `navigator.credentials` at once.
- [ ] **Step 4: Confirm it passes** Run: `npx vitest run --dir test` and `KRILL_E2E_PORT=48900 npx playwright test passkey admin-mock` · Expected: PASS
- [ ] **Step 5: Commit** `feat(web): unlock remote management with Face ID and fingerprint`

### Task 7: Check and documents

**Files:** Create `docs/analysis/40-remote-parity-r2.md` (the next number if it is already used) · Modify `docs/analysis/README.md`

- [ ] **Step 1:** Run `pnpm check` and all screen tests. Expected: all PASS.
- [ ] **Step 2:** In Safari of the iPhone and iPad simulators, with a test krill server, look at unlocking with the PIN, managing devices, the phone access screen and whether the keyboard covers things. If passkeys work in the simulator, look at them too, and if not, write that they do not.
- [ ] **Step 3:** Final review (the whole change once with fresh eyes). Look especially for ways around the lock.
- [ ] **Step 4:** Write the results and what could not be checked in the document and commit. `docs(analysis): remote parity R2 results`
- [ ] **Step 5:** Ask the user about merging and installing. After installing, R2 ends when the user registers Face ID in the home screen app of a real iPhone and iPad, unlocks, adds a new device and updates a daemon.

## Remaining risks

- Whether passkeys work in the home screen app of a real iPhone and iPad has not been checked yet. Even if they do not, all management can be done with the PIN.
- The additional lock does not fully block a lost phone (the limit in design section 7). If a phone is lost, revoke it on the local Mac.
