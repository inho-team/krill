import type { ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import * as z from 'zod'
import { LinkRefused, ScreenFailed, UpdateFailed, type DaemonLinks } from './daemon-links.js'
import type { HostsService } from './hosts-service.js'
import { toApiError } from '../shared/http.js'

/** 기기에 Pitter 데몬을 붙이고 뗀다. 기기 추가처럼 관리 기능이라 폰에서는 잠금을 풀어야 한다. */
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
  // 새 버전으로 다시 붙을 때까지 답하지 않는다(길면 1분 남짓). 진행은 기기 상태의 update로도 보인다.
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
  // 켜짐 상태는 데몬이 알려 줄 때만 바뀐다. 이 답은 데몬이 받았다는 뜻이다.
  app.put('/api/v1/hosts/:id/daemon/screen', async (c) => {
    const body = z.object({ enabled: z.boolean() }).safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '켜짐 값이 필요하다.' } satisfies ApiError, 400)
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
