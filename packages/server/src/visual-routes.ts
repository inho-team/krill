import type { ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
import { toApiError } from './http.js'

/** 채팅 그림 읽기. 채팅을 볼 수 있는 화면(맥 창과 등록한 폰)만 쓴다. 로그에 HTML과 파일 이름을 남기지 않는다. */
export function mountVisualRoutes(app: Hono, hosts: HostsService): void {
  app.get('/api/v1/hosts/:id/visual', async (c) => {
    const session = c.req.query('session')
    const file = c.req.query('file')
    c.header('cache-control', 'no-store')
    if (!session || !file)
      return c.json({ code: 'bad_request', message: 'session과 file이 필요하다.' } satisfies ApiError, 400)
    try {
      const { conn, read } = hosts.visualFor(c.req.param('id'))
      const lang = c.req.query('lang') === 'en' ? 'en' : 'ko'
      return c.json(await read(conn, session, file, { lang, signal: c.req.raw.signal }))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
}
