import { BrowserAddress, BrowserAnswer, BrowserReturn, type ApiError } from '@krill/protocol'
import type { Context, Hono } from 'hono'
import { BrowserError } from './browser-url.js'
import type { BrowserAgents } from './browser-agent.js'
import type { BrowserService } from './browser.js'
import { toApiError } from './http.js'

export const BROWSER_STATUS: Record<BrowserError['code'], 400 | 404 | 409 | 503> = {
  bad_url: 400,
  blocked_url: 400,
  page_closed: 404,
  space_closed: 404,
  limit_reached: 409,
  busy: 409,
  run_ended: 409,
  denied: 409,
  request_gone: 409,
  bad_request: 400,
  browser_unavailable: 503,
}

/** 내 브라우저 탭과, 에이전트 공간의 가져오기·돌려주기·승인·끝내기. 로컬 서버에만 붙인다(외부 포트에는 없다). 바뀐 목록은 WebSocket으로 간다. */
export function mountBrowserRoutes(app: Hono, browser: BrowserService, agents: BrowserAgents): void {
  const run = async (c: Context, fn: () => object | void | Promise<void>) => {
    try {
      return c.json((await fn()) ?? { ok: true })
    } catch (e) {
      if (e instanceof BrowserError)
        return c.json({ code: e.code, message: e.message } satisfies ApiError, BROWSER_STATUS[e.code])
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
  app.post('/api/v1/browser/login/reset', (c) => run(c, () => browser.resetLogin()))
  const spaces = '/api/v1/browser/spaces/:id'
  app.post(`${spaces}/take`, (c) => run(c, () => agents.take(id(c))))
  app.post(`${spaces}/return`, async (c) => {
    const body = BrowserReturn.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ code: 'bad_request', message: '잘못된 요청이다.' } satisfies ApiError, 400)
    return run(c, () => agents.giveBack(id(c), body.data.saveSite))
  })
  app.post(`${spaces}/answer`, async (c) => {
    const body = BrowserAnswer.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '잘못된 요청이다.' } satisfies ApiError, 400)
    return run(c, () => agents.answer(id(c), body.data.ask, body.data.allow))
  })
  app.delete(spaces, (c) => run(c, () => agents.finish(id(c))))
}
