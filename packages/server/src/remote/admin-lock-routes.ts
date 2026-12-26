import {
  AdminPin,
  CloudflarePatch,
  CUT_HEADER,
  PasskeyAssertion,
  PasskeyCreated,
  RemoteSettingsPatch,
  UNLOCK_HEADER,
  type ApiError,
} from '@pitter/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { Hono as App } from 'hono'
import type { AdminLock } from './admin-lock.js'
import { LockRefused } from './passkey.js'

type DeviceOf = (c: Context) => string

const refuse = (c: Context, status: 400 | 403 | 409, code: ApiError['code'], message: string) =>
  c.json({ code, message } satisfies ApiError, status)
const json = (c: Context) => c.req.json<unknown>().catch(() => null)

/** Mac window API: sets the PIN and unlocks locked devices. Not available on phones. */
export function mountAdminLockRoutes(app: Hono, lock: AdminLock): void {
  app.get('/api/v1/admin-lock', (c) => c.json(lock.status()))
  app.put('/api/v1/admin-lock/pin', async (c) => {
    const body = AdminPin.safeParse(await json(c))
    if (!body.success) return refuse(c, 400, 'bad_request', 'The PIN must be 6 to 12 digits.')
    await lock.setPin(body.data.pin)
    return c.json(lock.status())
  })
  app.delete('/api/v1/admin-lock/pin', (c) => {
    lock.clearPin()
    return c.json(lock.status())
  })
  app.post('/api/v1/admin-lock/devices/:id/reset', (c) => {
    lock.resetDevice(c.req.param('id'))
    return c.json(lock.status())
  })
}

/** The address this request came in on. Missing if it is not an origin the listener allows. */
export const originOf =
  (allowed: () => string[]) =>
  (c: Context): string | undefined => {
    const sent = c.req.header('origin')
    if (sent !== undefined) return allowed().find((o) => o === sent)
    // Browsers do not attach an origin to a GET to the same address.
    const host = c.req.header('host')
    return allowed().find((o) => new URL(o).host === host)
  }

/** Device API: opens and closes the lock. */
export function mountUnlockRoutes(
  app: Hono,
  lock: AdminLock,
  deviceOf: DeviceOf,
  origin: (c: Context) => string | undefined,
): void {
  /** If it does not match, answers 403 with the reason. */
  const answer = async (c: Context, run: () => object | Promise<object>) => {
    try {
      return c.json(await run())
    } catch (e) {
      if (e instanceof LockRefused) return refuse(c, 403, e.code, e.message)
      throw e
    }
  }
  const here = (c: Context) => {
    const o = origin(c)
    if (!o) throw new LockRefused('passkey_failed', 'Passkeys cannot be used at this address.')
    return o
  }
  // A page opened from another port on the same computer also sends the cookie. Check the origin so it cannot lock the PIN by failing on purpose.
  app.use('/api/v1/unlock/*', async (c, next) => {
    if (c.req.header('origin') !== undefined && !origin(c))
      return refuse(c, 403, 'forbidden', 'This origin is not allowed.')
    await next()
  })
  app.get('/api/v1/unlock', (c) => {
    const o = origin(c)
    return c.json(lock.unlockStatus(deviceOf(c), o && new URL(o).hostname))
  })
  app.delete('/api/v1/unlock', (c) => {
    lock.lock(deviceOf(c))
    return c.json({ ok: true })
  })
  app.post('/api/v1/unlock/pin', async (c) => {
    const body = AdminPin.safeParse(await json(c))
    if (!body.success) return refuse(c, 400, 'bad_request', 'The PIN must be 6 to 12 digits.')
    return answer(c, () => lock.unlockWithPin(deviceOf(c), body.data.pin))
  })
  // Accept registration only after the lock is opened, so a stolen cookie alone cannot add a passkey.
  app.use('/api/v1/unlock/passkey/register/*', unlockedOnly(lock, deviceOf))
  app.post('/api/v1/unlock/passkey/register/options', (c) =>
    answer(c, () => lock.passkeyOptions(deviceOf(c), here(c), 'create')),
  )
  app.post('/api/v1/unlock/passkey/register', async (c) => {
    const body = PasskeyCreated.safeParse(await json(c))
    if (!body.success) return refuse(c, 400, 'bad_request', 'The passkey value is not valid.')
    return answer(c, () => {
      lock.registerPasskey(deviceOf(c), here(c), body.data)
      return { ok: true }
    })
  })
  app.post('/api/v1/unlock/passkey/options', (c) => answer(c, () => lock.passkeyOptions(deviceOf(c), here(c), 'get')))
  app.post('/api/v1/unlock/passkey', async (c) => {
    const body = PasskeyAssertion.safeParse(await json(c))
    if (!body.success) return refuse(c, 400, 'bad_request', 'The passkey value is not valid.')
    return answer(c, () => lock.unlockWithPasskey(deviceOf(c), here(c), body.data))
  })
}

/** Passes only devices that opened the lock. */
export const unlockedOnly =
  (lock: AdminLock, deviceOf: DeviceOf): MiddlewareHandler =>
  async (c, next) => {
    if (!lock.isUnlocked(deviceOf(c), c.req.header(UNLOCK_HEADER)))
      return refuse(c, 403, 'locked', 'The remote admin lock must be opened.')
    await next()
  }

/** Puts every route attached by mount behind guard. Admin routes added later are locked automatically. */
export function mountLocked(app: Hono, mount: (app: Hono) => void, guard: MiddlewareHandler): void {
  const probe = new App()
  mount(probe)
  for (const { method, path } of probe.routes)
    if (method === 'ALL') app.all(path, guard)
    else app.on(method, path, guard)
  mount(app)
}

/** The way the phone came in. */
export type Via = 'tailscale' | 'cloudflare'
export type CutOptions = {
  via: Via
  deviceOf: DeviceOf
  /** Saved Cloudflare settings (without the token). */
  cloudflare(): { hostname?: string; team?: string; aud?: string }
  /** Applies a change that disconnects. The answer has already gone out. */
  patchRemote(p: RemoteSettingsPatch): Promise<unknown>
  patchCloudflare(p: CloudflarePatch): Promise<unknown>
  remoteStatus(): Promise<object>
  cloudflareStatus(): object
  log(line: string): void
}

/** A request that cuts its own connection is accepted only after the user confirms. A change that closes the access path is applied after the answer is sent. */
export function guardCut(app: Hono, o: CutOptions): void {
  const confirmed = (c: Context) => c.req.header(CUT_HEADER) === '1'
  const ask = (c: Context) =>
    refuse(
      c,
      409,
      'would_disconnect',
      'This will disconnect the connection you are using. You can turn it on again only on the Mac.',
    )
  const later = (c: Context, run: () => Promise<unknown>) => {
    const { outgoing } = c.env as { outgoing: NodeJS.EventEmitter }
    // Leave time for the front end (tailscale, cloudflared) to pass the answer to the phone.
    outgoing.once('close', () =>
      setTimeout(
        () => void run().catch((e: unknown) => o.log(`could not change access settings: ${(e as Error).message}`)),
        500,
      ),
    )
  }
  app.delete('/api/v1/devices/:id', async (c, next) => {
    if (c.req.param('id') === o.deviceOf(c) && !confirmed(c)) return ask(c)
    await next()
  })
  if (o.via === 'tailscale')
    app.patch('/api/v1/remote', async (c, next) => {
      const p = RemoteSettingsPatch.safeParse(await json(c)).data
      if (p?.enabled !== false) return next()
      if (!confirmed(c)) return ask(c)
      later(c, () => o.patchRemote(p))
      return c.json({ ...(await o.remoteStatus()), enabled: false })
    })
  else
    app.patch('/api/v1/remote/cloudflare', async (c, next) => {
      const p = CloudflarePatch.safeParse(await json(c)).data
      const now = o.cloudflare()
      const cuts =
        p &&
        (p.enabled === false ||
          p.token !== undefined ||
          (['hostname', 'team', 'aud'] as const).some((k) => p[k] !== undefined && p[k] !== now[k]))
      if (!cuts) return next()
      if (!confirmed(c)) return ask(c)
      const { token: _token, ...shown } = p
      later(c, () => o.patchCloudflare(p))
      return c.json({ ...o.cloudflareStatus(), ...shown })
    })
}
