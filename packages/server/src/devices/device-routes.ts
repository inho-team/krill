import type { ApiError } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import * as z from 'zod'
import { BadDeviceId, DeviceError, DeviceNotRunning } from './device-errors.js'
import type { DeviceService } from './devices.js'
import { toApiError } from '../shared/http.js'

const OpenBody = z.object({ phone: z.boolean().optional() }).passthrough()

/**
 * REST for the device pane. The device id (`ios:<udid>`, `android:<AVD or serial>`) goes encoded in the path.
 * If phoneClient is true (external listener, phone), opens at phone size regardless of the body.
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
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'phone must be true or false.' } satisfies ApiError, 400)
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
