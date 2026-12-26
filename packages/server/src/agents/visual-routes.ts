import { buildVisualDocument, newVisualChannel } from '@pitter/orca-client/visual-frame'
import { VisualPageRequest, type AgentImage, type AgentVisualPage, type ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'
import { terminalImage } from '../terminals/terminal-images.js'

/** Reads an image attached to a message. ok is false if the chat or image is unknown. */
export type ReadImage = (hostId: string, sessionId: string, itemId: string, index: number) => Promise<AgentImage>

/** Reads chat images. Only screens allowed to see the chat (the Mac window and registered phones) use it. HTML and file names are not logged. */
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
      return c.json({ code: 'bad_request', message: 'session, item and index are required.' } satisfies ApiError, 400)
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
      return c.json({ code: 'bad_request', message: 'session and file are required.' } satisfies ApiError, 400)
    try {
      const { conn, read } = hosts.visualFor(c.req.param('id'))
      const lang = c.req.query('lang') === 'en' ? 'en' : 'ko'
      return c.json(await read(conn, session, file, { lang, signal: c.req.raw.signal }))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  // The phone app has no secure random source, so it cannot build the frame document itself. The server builds it.
  app.post('/api/v1/hosts/:id/visual-page', async (c) => {
    c.header('cache-control', 'no-store')
    const body = VisualPageRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'session, file and theme are required.' } satisfies ApiError, 400)
    const { session, file, lang = 'ko', theme } = body.data
    try {
      const { conn, read } = hosts.visualFor(c.req.param('id'))
      const v = await read(conn, session, file, { lang, signal: c.req.raw.signal })
      if (!v.ok) return c.json(v satisfies AgentVisualPage)
      const channel = newVisualChannel()
      const page = buildVisualDocument({ html: v.html, channel, theme, isolated: v.isolated })
      return c.json({ ok: true, page, channel, isolated: v.isolated, links: v.links } satisfies AgentVisualPage)
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
}
