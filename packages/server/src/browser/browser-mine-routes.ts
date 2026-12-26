import { BrowserAddress, type ApiError, type BrowserMine } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { toApiError } from '../shared/http.js'
import type { LentTabs } from './browser-lent.js'
import type { BrowserService } from './browser.js'
import { BROWSER_STATUS } from './browser-status.js'
import { BrowserError } from './browser-url.js'

/**
 * My browser tabs used from a phone. Attached only to the external port.
 * Only a device that opened the admin lock can list, borrow and open. A tab already borrowed can be used until it is given back, even if the lock closes again.
 */
export function mountMineRoutes(
  app: Hono,
  browser: BrowserService,
  lent: LentTabs,
  { unlocked, deviceOf }: { unlocked(c: Context): boolean; deviceOf(c: Context): string },
): void {
  const base = '/api/v1/browser/mine'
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
  const locked = (c: Context) =>
    c.json({ code: 'locked', message: 'The admin lock must be opened.' } satisfies ApiError, 403)
  const id = (c: Context) => c.req.param('id')!
  const mine = (c: Context) => {
    if (!browser.isMine(id(c))) throw new BrowserError('page_closed', `This page is closed or does not exist: ${id(c)}`)
    return id(c)
  }

  app.get(base, (c) => {
    c.header('cache-control', 'no-store')
    const { available, pages } = browser.snapshot()
    const here = lent.of(deviceOf(c))
    const open = unlocked(c)
    return c.json({
      available,
      pages: open ? pages : pages.filter((p) => here.includes(p.id)),
      here,
      ...(open ? {} : { locked: true as const }),
    } satisfies BrowserMine)
  })
  // A new tab is used right away by the phone that opened it.
  app.post(base, async (c) => {
    if (!unlocked(c)) return locked(c)
    const body = BrowserAddress.omit({ host: true }).safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'An address is required.' } satisfies ApiError, 400)
    return run(c, async () => {
      const page = browser.openMine(browser.typed(body.data.url, body.data.typed))
      await lent.take(page.id, deviceOf(c))
      return { page: browser.myPage(page.id) ?? page }
    })
  })
  app.post(`${base}/reopen`, (c) =>
    unlocked(c)
      ? run(c, async () => {
          const page = browser.reopen()
          if (page) await lent.take(page.id, deviceOf(c))
          return { page: page ?? null }
        })
      : locked(c),
  )
  app.post(`${base}/:id/take`, (c) => (unlocked(c) ? run(c, () => lent.take(mine(c), deviceOf(c))) : locked(c)))
  app.post(`${base}/:id/return`, (c) =>
    run(c, () => {
      lent.only(mine(c), deviceOf(c))
      return lent.giveBack(id(c))
    }),
  )
  app.delete(`${base}/:id`, (c) => {
    if (!unlocked(c) && lent.holder(id(c)) !== deviceOf(c)) return locked(c)
    return run(c, () => browser.closePage(mine(c)))
  })
}
