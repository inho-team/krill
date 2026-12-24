import { terminalImage } from './terminal-images.js'
import type { AgentImage, ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
import { toApiError } from './http.js'

/** 메시지에 붙인 그림을 읽는다. 채팅이나 그림을 모르면 ok가 false다. */
export type ReadImage = (hostId: string, sessionId: string, itemId: string, index: number) => Promise<AgentImage>

/** 채팅 그림 읽기. 채팅을 볼 수 있는 화면(맥 창과 등록한 폰)만 쓴다. 로그에 HTML과 파일 이름을 남기지 않는다. */
export function mountVisualRoutes(app: Hono, hosts: HostsService, image: ReadImage): void {
  app.get('/api/v1/hosts/:id/terminal-image', async (c) => {
    const { key, index = '' } = c.req.query()
    c.header('cache-control', 'no-store')
    if (!key || key.length !== 36 || !/^\d{1,2}$/.test(index)) return c.json({ ok: false }, 400)
    return c.json(await terminalImage(hosts, c.req.param('id'), key, Number(index), c.req.raw.signal))
  })
  app.get('/api/v1/hosts/:id/chat-image', async (c) => {
    const { session, item, index = '' } = c.req.query()
    c.header('cache-control', 'no-store')
    if (!session || !item || !/^\d{1,3}$/.test(index))
      return c.json({ code: 'bad_request', message: 'session, item, index가 필요하다.' } satisfies ApiError, 400)
    try {
      return c.json(await image(c.req.param('id'), session, item, Number(index)))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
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
