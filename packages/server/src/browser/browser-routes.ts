import {
  BrowserAct,
  BrowserAddress,
  BrowserAnswer,
  BrowserDownloadAct,
  BrowserImport,
  BrowserImportFile,
  BrowserPermissionSet,
  BrowserDocOpen,
  BrowserMarks,
  BrowserOpen,
  BrowserPickAt,
  BrowserPickStart,
  BrowserPickStep,
  BrowserProfileName,
  BrowserProfilePick,
  BrowserPrefsPatch,
  BrowserProbe,
  BrowserReturn,
  BrowserSearchSet,
  BrowserSend,
  BrowserTake,
  type ApiError,
  type BrowserActionError,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { ActionError } from '@pitter/browser'
import { BROWSER_STATUS } from './browser-status.js'
import { BrowserError } from './browser-url.js'
import type { LentTabs } from './browser-lent.js'
import type { BrowserAgents } from './browser-agent.js'
import { spaceOf } from './browser-screen.js'
import { probeServers } from './browser-probe.js'
import type { BrowserService } from './browser.js'
import type { BrowserImporter } from './browser-import/index.js'
import type { RemotePicker } from './browser-pick-at.js'
import type { BrowserPicker } from './browser-pick.js'
import { toApiError } from '../shared/http.js'

const MAX_COOKIE_FILE = 20 * 1024 * 1024

/** What can be done in a space taken over from a phone. The rest touches the Mac's windows and files. */
const PHONE_ACTS = new Set<BrowserAct['do']>(['forward', 'stop', 'hardReload'])
/** What else can be done with my tab borrowed by a phone: answering what the page asked. Opening in the default browser happens on the computer. */
const LENT_ACTS = new Set<BrowserAct['do']>([...PHONE_ACTS, 'answer', 'popup', 'passkey'])
const phoneMay = (mine: boolean, a: BrowserAct) =>
  (mine ? LENT_ACTS : PHONE_ACTS).has(a.do) && !(a.do === 'passkey' && a.to === 'open')

/**
 * My browser tabs, and taking over, giving back, approving and ending agent spaces. The changed list goes over WebSocket.
 * picker: picks an element on a page in the Pitter window on the Mac. Given only to the port that window uses. Phones pick the element at the pressed spot with phone.picker.
 * send: sends the picked element to a chat.
 * importer: imports from other browsers. Given only to the Mac window.
 * phone: attached to the external port. Only my tabs borrowed by that phone can be moved, sign-ins cannot be reset, and taking over is always remote control.
 * lent: takes back my tabs lent to a phone. Given only to this computer's screen.
 */
export function mountBrowserRoutes(
  app: Hono,
  browser: BrowserService,
  agents: BrowserAgents,
  {
    phone,
    lent,
    picker,
    send,
    importer,
  }: {
    phone?: { lent: LentTabs; deviceOf(c: Context): string; picker?: RemotePicker }
    lent?: LentTabs
    picker?: BrowserPicker
    importer?: BrowserImporter
    send?: (m: BrowserSend) => Promise<void>
  } = {},
): void {
  const run = async (c: Context, fn: () => object | void | Promise<object | void>) => {
    try {
      return c.json((await fn()) ?? { ok: true })
    } catch (e) {
      if (e instanceof BrowserError)
        return c.json({ code: e.code, message: e.message } satisfies ApiError, BROWSER_STATUS[e.code])
      const { status, body } = toApiError(e)
      if (e instanceof ActionError)
        return c.json({ ...body, browserFailure: e.code } satisfies BrowserActionError, status)
      return c.json(body, status)
    }
  }
  const withAddress = async (c: Context, fn: (a: BrowserAddress) => object | void) => {
    const body = BrowserAddress.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'An address is required.' } satisfies ApiError, 400)
    return run(c, () => fn(body.data))
  }
  const id = (c: Context) => c.req.param('id')!
  /** A page this screen may move. For a phone, my tabs it did not borrow are treated as missing. */
  const pageId = (c: Context) => {
    if (phone && browser.isMine(id(c))) phone.lent.only(id(c), phone.deviceOf(c))
    else if (phone) agents.onlyRemote(spaceOf(id(c)))
    return id(c)
  }
  const pages = '/api/v1/browser/pages'
  if (!phone)
    app.post(pages, async (c) => {
      const body = BrowserOpen.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'An address is required.' } satisfies ApiError, 400)
      return run(c, () => browser.openMine(body.data.url, body.data.at))
    })
  if (!phone)
    app.post('/api/v1/browser/docs', async (c) => {
      const body = BrowserDocOpen.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: 'A file is required.' } satisfies ApiError, 400)
      return run(c, () => browser.openDoc(body.data))
    })
  app.post(`${pages}/:id/navigate`, (c) =>
    withAddress(c, (a) => browser.navigate(pageId(c), a.url, a.typed, phone ? undefined : a.host)),
  )
  app.post(`${pages}/:id/back`, (c) => run(c, () => browser.back(pageId(c))))
  app.post(`${pages}/:id/reload`, (c) => run(c, () => browser.reload(pageId(c))))
  app.post(`${pages}/:id/act`, async (c) => {
    const body = BrowserAct.safeParse(await c.req.json().catch(() => null))
    if (!body.success || (phone && !phoneMay(browser.isMine(id(c)), body.data)))
      return c.json({ code: 'bad_request', message: 'This action is not possible.' } satisfies ApiError, 400)
    return run(c, () => browser.act(pageId(c), body.data))
  })
  if (!phone) {
    app.get('/api/v1/browser/history', (c) => {
      const limit = Math.min(Math.max(Number(c.req.query('limit')) || 200, 1), 1000)
      return c.json({ visits: browser.history.find((c.req.query('q') ?? '').slice(0, 1000), limit) })
    })
    app.get('/api/v1/browser/top', (c) => c.json({ visits: browser.history.top(8) }))
    app.get('/api/v1/browser/icon', async (c) => {
      const icon = await browser.icon(c.req.query('url') ?? '').catch(() => undefined)
      if (!icon) return c.json({ code: 'not_found', message: 'There is no icon.' } satisfies ApiError, 404)
      return c.body(new Uint8Array(icon.data), 200, {
        'content-type': icon.type,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff',
        // Even if the SVG is opened directly, code inside it does not run.
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      })
    })
    app.put('/api/v1/browser/prefs', async (c) => {
      const body = BrowserPrefsPatch.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: 'Unknown setting.' } satisfies ApiError, 400)
      return run(c, () => browser.setPrefs(body.data))
    })
    app.get('/api/v1/browser/permissions', (c) => c.json({ sites: browser.sitePermissions() }))
    app.put('/api/v1/browser/permissions', async (c) => {
      const body = BrowserPermissionSet.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: 'Unknown permission.' } satisfies ApiError, 400)
      return run(c, () => browser.permit(body.data))
    })
    app.delete('/api/v1/browser/data', (c) => run(c, () => browser.clearData(c.req.query('profile') || undefined)))
    const profiles = '/api/v1/browser/profiles'
    const withName = async (c: Context, fn: (name: string) => object | void) => {
      const body = BrowserProfileName.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: 'A name is required.' } satisfies ApiError, 400)
      return run(c, () => fn(body.data.name))
    }
    app.post(profiles, (c) => withName(c, (name) => browser.createProfile(name)))
    app.put(`${profiles}/:id`, (c) => withName(c, (name) => browser.renameProfile(id(c), name)))
    app.delete(`${profiles}/:id`, (c) => run(c, () => browser.deleteProfile(id(c))))
    app.put(`${pages}/:id/profile`, async (c) => {
      const body = BrowserProfilePick.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'A profile is required.' } satisfies ApiError, 400)
      return run(c, () => browser.switchProfile(id(c), body.data.profile))
    })
    app.post('/api/v1/browser/servers', async (c) => {
      const body = BrowserProbe.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: 'A port is required.' } satisfies ApiError, 400)
      return run(c, async () => ({ servers: await probeServers(body.data.ports.filter((p) => browser.mayProbe(p))) }))
    })
    // Without an address, deletes everything.
    app.delete('/api/v1/browser/history', (c) => run(c, () => browser.history.forget(c.req.query('url'))))
    app.post('/api/v1/browser/reopen', (c) => run(c, () => ({ page: browser.reopen() ?? null })))
    app.put('/api/v1/browser/search', async (c) => {
      const body = BrowserSearchSet.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: 'Unknown search site.' } satisfies ApiError, 400)
      return run(c, () => void (browser.search = body.data.engine))
    })
    app.post('/api/v1/browser/downloads/:id', async (c) => {
      const body = BrowserDownloadAct.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'This action is not possible.' } satisfies ApiError, 400)
      return run(c, () => browser.download(id(c), body.data.do))
    })
    app.delete(`${pages}/:id`, (c) => run(c, () => browser.closePage(id(c))))
    app.post('/api/v1/browser/login/reset', (c) => run(c, () => browser.resetLogin()))
  }
  if (lent) app.post(`${pages}/:id/reclaim`, (c) => run(c, () => lent.giveBack(id(c))))
  if (importer) {
    const base = '/api/v1/browser/import'
    app.get(`${base}/sources`, (c) => run(c, async () => ({ sources: await importer.sources() })))
    app.get(`${base}/sites`, (c) =>
      run(c, () => importer.sites(c.req.query('source') ?? '', c.req.query('profile') ?? '')),
    )
    app.post(base, async (c) => {
      const body = BrowserImport.safeParse(await c.req.json().catch(() => null))
      if (!body.success || !(body.data.cookies || body.data.history || body.data.passwords))
        return c.json({ code: 'bad_request', message: 'Choose what to import.' } satisfies ApiError, 400)
      return run(c, () => importer.run(body.data))
    })
    app.post(`${base}/file`, bodyLimit({ maxSize: MAX_COOKIE_FILE }), async (c) => {
      const body = BrowserImportFile.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: 'A file is required.' } satisfies ApiError, 400)
      return run(c, () => importer.file(body.data.text, body.data.into))
    })
  }
  if (picker) {
    // Dropping the connection ends the pick too.
    app.post(`${pages}/:id/pick`, async (c) => {
      const body = BrowserPickStart.safeParse(await c.req.json().catch(() => ({})))
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'The request is not valid.' } satisfies ApiError, 400)
      return run(c, async () => ({
        element: (await picker.pick(id(c), c.req.raw.signal, body.data.copy)) ?? null,
      }))
    })
    app.post(`${pages}/:id/pick/step`, async (c) => {
      const body = BrowserPickStep.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'The element to move to is required.' } satisfies ApiError, 400)
      return run(c, async () => ({ element: (await picker.step(id(c), body.data)) ?? null }))
    })
    app.put(`${pages}/:id/marks`, async (c) => {
      const body = BrowserMarks.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'The numbers to attach are not valid.' } satisfies ApiError, 400)
      return run(c, () => picker.mark(id(c), body.data.marks))
    })
  }
  const away = phone?.picker
  if (away) {
    app.post(`${pages}/:id/pick/at`, async (c) => {
      const body = BrowserPickAt.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'The pressed spot is required.' } satisfies ApiError, 400)
      return run(c, async () => ({ element: (await away.at(pageId(c), body.data)) ?? null }))
    })
    app.post(`${pages}/:id/pick/step`, async (c) => {
      const body = BrowserPickStep.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: 'The element to move to is required.' } satisfies ApiError, 400)
      return run(c, async () => ({ element: (await away.step(pageId(c), body.data)) ?? null }))
    })
  }
  if (send)
    app.post('/api/v1/browser/send', async (c) => {
      const body = BrowserSend.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json(
          { code: 'bad_request', message: 'The text and the chat to send to are required.' } satisfies ApiError,
          400,
        )
      return run(c, () => send(body.data))
    })
  const spaces = '/api/v1/browser/spaces/:id'
  app.post(`${spaces}/take`, async (c) => {
    const body = BrowserTake.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'The request is not valid.' } satisfies ApiError, 400)
    return run(c, () => agents.take(id(c), !!phone || body.data.remote === true))
  })
  app.post(`${spaces}/return`, async (c) => {
    const body = BrowserReturn.safeParse(await c.req.json().catch(() => ({})))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'The request is not valid.' } satisfies ApiError, 400)
    return run(c, () => {
      if (phone) agents.onlyRemote(id(c))
      return agents.giveBack(id(c), body.data.saveSite)
    })
  })
  app.post(`${spaces}/answer`, async (c) => {
    const body = BrowserAnswer.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'The request is not valid.' } satisfies ApiError, 400)
    return run(c, () => agents.answer(id(c), body.data.ask, body.data.allow, !!phone))
  })
  app.delete(spaces, (c) => run(c, () => agents.finish(id(c))))
}
