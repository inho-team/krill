import type { ApiError } from '@krill/protocol'
import type { Hono } from 'hono'
import { LinkRefused, type DaemonLinks } from './daemon-links.js'
import type { HostsService } from './hosts-service.js'
import { toApiError } from './http.js'

/** 기기에 krill 데몬을 붙이고 뗀다. 기기 추가처럼 로컬 창에서만 한다. */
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
  app.delete('/api/v1/hosts/:id/daemon', async (c) => {
    await links.unlink(c.req.param('id'))
    return c.json({ ok: true })
  })
}
