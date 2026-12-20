import {
  AdminPin,
  CloudflarePatch,
  CUT_HEADER,
  RemoteSettingsPatch,
  UNLOCK_HEADER,
  type ApiError,
} from '@krill/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import { Hono as App } from 'hono'
import { LockRefused, type AdminLock } from './admin-lock.js'

type DeviceOf = (c: Context) => string

const refuse = (c: Context, status: 400 | 403 | 409, code: ApiError['code'], message: string) =>
  c.json({ code, message } satisfies ApiError, status)
const json = (c: Context) => c.req.json<unknown>().catch(() => null)

/** 맥 창 API: PIN을 정하고 잠긴 기기를 푼다. 폰에는 없다. */
export function mountAdminLockRoutes(app: Hono, lock: AdminLock): void {
  app.get('/api/v1/admin-lock', (c) => c.json(lock.status()))
  app.put('/api/v1/admin-lock/pin', async (c) => {
    const body = AdminPin.safeParse(await json(c))
    if (!body.success) return refuse(c, 400, 'bad_request', 'PIN은 숫자 6~12자리다.')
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

/** 기기 API: 잠금을 풀고 다시 잠근다. */
export function mountUnlockRoutes(app: Hono, lock: AdminLock, deviceOf: DeviceOf): void {
  app.get('/api/v1/unlock', (c) => c.json(lock.unlockStatus(deviceOf(c))))
  app.delete('/api/v1/unlock', (c) => {
    lock.lock(deviceOf(c))
    return c.json({ ok: true })
  })
  app.post('/api/v1/unlock/pin', async (c) => {
    const body = AdminPin.safeParse(await json(c))
    if (!body.success) return refuse(c, 400, 'bad_request', 'PIN은 숫자 6~12자리다.')
    try {
      return c.json(await lock.unlockWithPin(deviceOf(c), body.data.pin))
    } catch (e) {
      if (e instanceof LockRefused) return refuse(c, 403, e.code, e.message)
      throw e
    }
  })
}

/** 잠금을 푼 기기만 지나간다. */
export const unlockedOnly =
  (lock: AdminLock, deviceOf: DeviceOf): MiddlewareHandler =>
  async (c, next) => {
    if (!lock.isUnlocked(deviceOf(c), c.req.header(UNLOCK_HEADER)))
      return refuse(c, 403, 'locked', '원격 관리 잠금을 풀어야 한다.')
    await next()
  }

/** mount가 붙이는 경로를 모두 guard 뒤에 둔다. 나중에 더한 관리 경로도 저절로 잠긴다. */
export function mountLocked(app: Hono, mount: (app: Hono) => void, guard: MiddlewareHandler): void {
  const probe = new App()
  mount(probe)
  for (const { method, path } of probe.routes)
    if (method === 'ALL') app.all(path, guard)
    else app.on(method, path, guard)
  mount(app)
}

/** 폰이 들어온 길. */
export type Via = 'tailscale' | 'cloudflare'
export type CutOptions = {
  via: Via
  deviceOf: DeviceOf
  /** 저장된 Cloudflare 설정(토큰은 없다). */
  cloudflare(): { hostname?: string; team?: string; aud?: string }
  /** 끊기는 변경을 적용한다. 답은 이미 나갔다. */
  patchRemote(p: RemoteSettingsPatch): Promise<unknown>
  patchCloudflare(p: CloudflarePatch): Promise<unknown>
  remoteStatus(): Promise<object>
  cloudflareStatus(): object
  log(line: string): void
}

/** 자기 접속을 끊는 요청은 사용자가 확인한 뒤에만 받는다. 접속 길을 닫는 변경은 답을 보낸 다음 적용한다. */
export function guardCut(app: Hono, o: CutOptions): void {
  const confirmed = (c: Context) => c.req.header(CUT_HEADER) === '1'
  const ask = (c: Context) => refuse(c, 409, 'would_disconnect', '지금 쓰는 접속이 끊긴다. 맥북에서만 다시 켤 수 있다.')
  const later = (c: Context, run: () => Promise<unknown>) => {
    const { outgoing } = c.env as { outgoing: NodeJS.EventEmitter }
    // 앞단(tailscale·cloudflared)이 답을 폰까지 넘길 시간을 둔다.
    outgoing.once('close', () =>
      setTimeout(() => void run().catch((e: unknown) => o.log(`접속 설정 변경 실패: ${(e as Error).message}`)), 500),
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
