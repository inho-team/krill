import { LogRequest, type ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import { BadDeviceId } from './device-errors.js'
import { toApiError } from '../shared/http.js'
import { LogError, type LogService } from './logs.js'

/**
 * The log tab reads recent lines. Logs may contain secrets.
 * phone: attached to the external port (registered phones, user's decision 2026-12-25). Phones do not have my browser tabs, so those logs are not given.
 */
export function mountLogRoutes(app: Hono, logs: LogService, { phone = false }: { phone?: boolean } = {}): void {
  app.post('/api/v1/logs/read', async (c) => {
    const body = LogRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'A log source is required.' } satisfies ApiError, 400)
    if (phone && body.data.source.kind === 'page')
      return c.json(
        { code: 'bad_request', message: 'Logs of my browser tabs cannot be read on a phone.' } satisfies ApiError,
        400,
      )
    try {
      return c.json(await logs.read(body.data))
    } catch (e) {
      if (e instanceof BadDeviceId) return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
      if (e instanceof LogError) return c.json({ code: 'log_unavailable', message: e.message } satisfies ApiError, 409)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
}
