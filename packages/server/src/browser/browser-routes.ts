import { BrowserAddress, BrowserAnswer, BrowserReturn, BrowserSend, BrowserTake, type ApiError } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { BrowserError } from './browser-url.js'
import type { BrowserAgents } from './browser-agent.js'
import { spaceOf } from './browser-screen.js'
import type { BrowserService } from './browser.js'
import type { BrowserPicker } from './browser-pick.js'
import { toApiError } from '../shared/http.js'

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
  session_gone: 404,
  no_images: 409,
  elsewhere: 409,
  bad_request: 400,
  browser_unavailable: 503,
}

/**
 * 내 브라우저 탭과, 에이전트 공간의 가져오기·돌려주기·승인·끝내기. 바뀐 목록은 WebSocket으로 간다.
 * picker·send: 요소를 고르고 채팅에 보낸다. 맥의 Pitter 창이 쓰는 포트에만 준다.
 * phone: 외부 포트에 붙인다. 내 탭과 로그인 초기화는 없고, 가져오면 늘 원격 조작이다.
 */
export function mountBrowserRoutes(
  app: Hono,
  browser: BrowserService,
  agents: BrowserAgents,
  {
    phone = false,
    picker,
    send,
  }: { phone?: boolean; picker?: BrowserPicker; send?: (m: BrowserSend) => Promise<void> } = {},
): void {
  const run = async (c: Context, fn: () => object | void | Promise<object | void>) => {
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
  /** 이 화면이 움직여도 되는 페이지. 폰에는 내 탭이 없는 것과 같다. */
  const pageId = (c: Context) => {
    if (phone && browser.isMine(id(c))) throw new BrowserError('page_closed', `닫혔거나 없는 페이지다: ${id(c)}`)
    if (phone) agents.onlyRemote(spaceOf(id(c)))
    return id(c)
  }
  const pages = '/api/v1/browser/pages'
  if (!phone) app.post(pages, (c) => withAddress(c, (url) => browser.openMine(url)))
  app.post(`${pages}/:id/navigate`, (c) => withAddress(c, (url) => browser.navigate(pageId(c), url)))
  app.post(`${pages}/:id/back`, (c) => run(c, () => browser.back(pageId(c))))
  app.post(`${pages}/:id/reload`, (c) => run(c, () => browser.reload(pageId(c))))
  if (!phone) {
    app.delete(`${pages}/:id`, (c) => run(c, () => browser.closePage(id(c))))
    app.post('/api/v1/browser/login/reset', (c) => run(c, () => browser.resetLogin()))
  }
  // 연결을 끊으면 고르기도 끝난다.
  if (picker)
    app.post(`${pages}/:id/pick`, (c) =>
      run(c, async () => ({ element: (await picker.pick(id(c), c.req.raw.signal)) ?? null })),
    )
  if (send)
    app.post('/api/v1/browser/send', async (c) => {
      const body = BrowserSend.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: '보낼 글과 채팅이 필요하다.' } satisfies ApiError, 400)
      return run(c, () => send(body.data))
    })
  const spaces = '/api/v1/browser/spaces/:id'
  app.post(`${spaces}/take`, async (c) => {
    const body = BrowserTake.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ code: 'bad_request', message: '잘못된 요청이다.' } satisfies ApiError, 400)
    return run(c, () => agents.take(id(c), phone || body.data.remote === true))
  })
  app.post(`${spaces}/return`, async (c) => {
    const body = BrowserReturn.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) return c.json({ code: 'bad_request', message: '잘못된 요청이다.' } satisfies ApiError, 400)
    return run(c, () => {
      if (phone) agents.onlyRemote(id(c))
      return agents.giveBack(id(c), body.data.saveSite)
    })
  })
  app.post(`${spaces}/answer`, async (c) => {
    const body = BrowserAnswer.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ code: 'bad_request', message: '잘못된 요청이다.' } satisfies ApiError, 400)
    return run(c, () => agents.answer(id(c), body.data.ask, body.data.allow, phone))
  })
  app.delete(spaces, (c) => run(c, () => agents.finish(id(c))))
}
