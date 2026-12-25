import type { ApiError } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import * as z from 'zod'
import { BadDeviceId, DeviceError, DeviceNotRunning } from './device-errors.js'
import type { DeviceService } from './devices.js'
import { toApiError } from '../shared/http.js'

const OpenBody = z.object({ phone: z.boolean().optional() }).passthrough()

/**
 * 기기 칸 REST. 기기 id(`ios:<udid>`, `android:<AVD 또는 serial>`)는 경로에 인코딩해 넣는다.
 * phoneClient가 참이면(외부 리스너, 폰) body와 상관없이 폰 크기로 연다.
 */
export function mountDeviceRoutes(app: Hono, devices: DeviceService, opts: { phoneClient: boolean }): void {
  const fail = (c: Context, e: unknown) => {
    if (e instanceof BadDeviceId) return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
    if (e instanceof DeviceNotRunning) return c.json({ code: 'not_found', message: e.message } satisfies ApiError, 404)
    if (e instanceof DeviceError) return c.json({ code: 'orca_error', message: e.message } satisfies ApiError, 502)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }
  const base = '/api/v1/hosts/:id/devices'
  app.get(base, async (c) => {
    try {
      return c.json(await devices.list(c.req.param('id')))
    } catch (e) {
      return fail(c, e)
    }
  })
  app.post(`${base}/:deviceId/open`, async (c) => {
    try {
      const body = OpenBody.safeParse(await c.req.json().catch(() => ({})))
      if (!body.success) return c.json({ code: 'bad_request', message: 'phone은 참·거짓이다.' } satisfies ApiError, 400)
      const phone = opts.phoneClient || body.data.phone === true
      return c.json({ session: await devices.open(c.req.param('id'), c.req.param('deviceId'), phone) })
    } catch (e) {
      return fail(c, e)
    }
  })
  app.post(`${base}/:deviceId/shutdown`, async (c) => {
    try {
      await devices.shutdown(c.req.param('id'), c.req.param('deviceId'))
      return c.body(null, 204)
    } catch (e) {
      return fail(c, e)
    }
  })
}
