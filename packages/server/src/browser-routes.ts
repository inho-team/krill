import { BrowserAddress, type ApiError } from '@krill/protocol'
import type { Context, Hono } from 'hono'
import { BrowserError } from './browser-url.js'
import type { BrowserService } from './browser.js'
import { toApiError } from './http.js'

const STATUS: Record<BrowserError['code'], 400 | 404 | 409 | 503> = {
  bad_url: 400,
  blocked_url: 400,
  page_closed: 404,
  space_closed: 404,
  limit_reached: 409,
  browser_unavailable: 503,
}

/** 내 브라우저 탭. 로컬 서버에만 붙인다(외부 포트에는 없다). 바뀐 목록은 WebSocket으로 간다. */
export function mountBrowserRoutes(app: Hono, browser: BrowserService): void {
  const run = (c: Context, fn: () => object | void) => {
    try {
      return c.json(fn() ?? { ok: true })
    } catch (e) {
      if (e instanceof BrowserError)
        return c.json({ code: e.code, message: e.message } satisfies ApiError, STATUS[e.code])
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  const withAddress = async (c: Context, fn: (url: string) => object | void) => {
    const body = BrowserAddress.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '주소가 필요하다.' } satisfies ApiError, 400)
    return run(c, () => fn(body.data.url))
  }
  const id = (c: Context) => c.req.param('id')!
  const pages = '/api/v1/browser/pages'
  app.post(pages, (c) => withAddress(c, (url) => browser.openMine(url)))
  app.post(`${pages}/:id/navigate`, (c) => withAddress(c, (url) => browser.navigate(id(c), url)))
  app.post(`${pages}/:id/back`, (c) => run(c, () => browser.back(id(c))))
  app.post(`${pages}/:id/reload`, (c) => run(c, () => browser.reload(id(c))))
  app.delete(`${pages}/:id`, (c) => run(c, () => browser.closePage(id(c))))
}
