import type { ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import * as z from 'zod'
import { LinkRefused, ScreenFailed, UpdateFailed, type DaemonLinks } from './daemon-links.js'
import type { HostsService } from './hosts-service.js'
import { toApiError } from '../shared/http.js'

/** Attaches and detaches the Pitter daemon on a device. An admin feature like adding a device, so phones must open the lock. */
export function mountDaemonRoutes(app: Hono, hosts: HostsService, links: DaemonLinks): void {
  app.put('/api/v1/hosts/:id/daemon', async (c) => {
    const id = c.req.param('id')
    const { code } = ((await c.req.json().catch(() => null)) ?? {}) as { code?: unknown }
    try {
      hosts.connection(id)
      await links.link(id, typeof code === 'string' ? code : '')
      return c.json({ ok: true })
    } catch (e) {
      if (e instanceof LinkRefused)
        return c.json({ code: `daemon_${e.code}`, message: e.message } satisfies ApiError, 400)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  // Does not answer until it reattaches with the new version (a little over a minute at most). Progress also shows in update in the device state.
  app.post('/api/v1/hosts/:id/daemon/update', async (c) => {
    try {
      await links.update(c.req.param('id'))
      return c.json({ ok: true })
    } catch (e) {
      if (e instanceof UpdateFailed)
        return c.json({ code: `daemon_${e.code}`, message: e.message } satisfies ApiError, 400)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  // The on state changes only when the daemon reports it. This answer means the daemon accepted it.
  app.put('/api/v1/hosts/:id/daemon/screen', async (c) => {
    const body = z.object({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'The on/off value is required.' } satisfies ApiError, 400)
    try {
      hosts.connection(c.req.param('id'))
      await links.setScreen(c.req.param('id'), body.data.enabled)
      return c.json({ ok: true })
    } catch (e) {
      if (e instanceof ScreenFailed)
        return c.json({ code: 'daemon_screen_failed', message: e.message } satisfies ApiError, 400)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  app.delete('/api/v1/hosts/:id/daemon', async (c) => {
    await links.unlink(c.req.param('id'))
    return c.json({ ok: true })
  })
}
