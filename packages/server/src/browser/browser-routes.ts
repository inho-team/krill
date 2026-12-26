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

/** 폰에서 가져온 공간에 할 수 있는 일. 나머지는 맥의 창과 파일을 건드린다. */
const PHONE_ACTS = new Set<BrowserAct['do']>(['forward', 'stop', 'hardReload'])
/** 폰이 빌린 내 탭에 더 할 수 있는 일: 페이지가 물은 것에 답한다. 기본 브라우저로 여는 것은 컴퓨터에서 한다. */
const LENT_ACTS = new Set<BrowserAct['do']>([...PHONE_ACTS, 'answer', 'popup', 'passkey'])
const phoneMay = (mine: boolean, a: BrowserAct) =>
  (mine ? LENT_ACTS : PHONE_ACTS).has(a.do) && !(a.do === 'passkey' && a.to === 'open')

/**
 * 내 브라우저 탭과, 에이전트 공간의 가져오기·돌려주기·승인·끝내기. 바뀐 목록은 WebSocket으로 간다.
 * picker: 맥의 Pitter 창에 놓인 페이지에서 요소를 고른다. 그 창이 쓰는 포트에만 준다. 폰은 phone.picker로 누른 자리의 요소를 고른다.
 * send: 고른 요소를 채팅에 보낸다.
 * importer: 다른 브라우저에서 가져온다. 맥의 창에만 준다.
 * phone: 외부 포트에 붙인다. 내 탭은 그 폰이 빌린 것만 움직이고, 로그인 초기화는 없고, 가져오면 늘 원격 조작이다.
 * lent: 폰에 빌려준 내 탭을 돌려받는다. 이 컴퓨터의 화면에만 준다.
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
    if (!body.success) return c.json({ code: 'bad_request', message: '주소가 필요하다.' } satisfies ApiError, 400)
    return run(c, () => fn(body.data))
  }
  const id = (c: Context) => c.req.param('id')!
  /** 이 화면이 움직여도 되는 페이지. 폰에는 빌리지 않은 내 탭이 없는 것과 같다. */
  const pageId = (c: Context) => {
    if (phone && browser.isMine(id(c))) phone.lent.only(id(c), phone.deviceOf(c))
    else if (phone) agents.onlyRemote(spaceOf(id(c)))
    return id(c)
  }
  const pages = '/api/v1/browser/pages'
  if (!phone)
    app.post(pages, async (c) => {
      const body = BrowserOpen.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '주소가 필요하다.' } satisfies ApiError, 400)
      return run(c, () => browser.openMine(body.data.url, body.data.at))
    })
  if (!phone)
    app.post('/api/v1/browser/docs', async (c) => {
      const body = BrowserDocOpen.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '파일이 필요하다.' } satisfies ApiError, 400)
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
      return c.json({ code: 'bad_request', message: '할 수 없는 일이다.' } satisfies ApiError, 400)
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
      if (!icon) return c.json({ code: 'not_found', message: '아이콘이 없다.' } satisfies ApiError, 404)
      return c.body(new Uint8Array(icon.data), 200, {
        'content-type': icon.type,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff',
        // SVG를 바로 열어도 안의 코드가 돌지 않는다.
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      })
    })
    app.put('/api/v1/browser/prefs', async (c) => {
      const body = BrowserPrefsPatch.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '모르는 설정이다.' } satisfies ApiError, 400)
      return run(c, () => browser.setPrefs(body.data))
    })
    app.get('/api/v1/browser/permissions', (c) => c.json({ sites: browser.sitePermissions() }))
    app.put('/api/v1/browser/permissions', async (c) => {
      const body = BrowserPermissionSet.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '모르는 권한이다.' } satisfies ApiError, 400)
      return run(c, () => browser.permit(body.data))
    })
    app.delete('/api/v1/browser/data', (c) => run(c, () => browser.clearData(c.req.query('profile') || undefined)))
    const profiles = '/api/v1/browser/profiles'
    const withName = async (c: Context, fn: (name: string) => object | void) => {
      const body = BrowserProfileName.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '이름이 필요하다.' } satisfies ApiError, 400)
      return run(c, () => fn(body.data.name))
    }
    app.post(profiles, (c) => withName(c, (name) => browser.createProfile(name)))
    app.put(`${profiles}/:id`, (c) => withName(c, (name) => browser.renameProfile(id(c), name)))
    app.delete(`${profiles}/:id`, (c) => run(c, () => browser.deleteProfile(id(c))))
    app.put(`${pages}/:id/profile`, async (c) => {
      const body = BrowserProfilePick.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '프로필이 필요하다.' } satisfies ApiError, 400)
      return run(c, () => browser.switchProfile(id(c), body.data.profile))
    })
    app.post('/api/v1/browser/servers', async (c) => {
      const body = BrowserProbe.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '포트가 필요하다.' } satisfies ApiError, 400)
      return run(c, async () => ({ servers: await probeServers(body.data.ports.filter((p) => browser.mayProbe(p))) }))
    })
    // 주소를 주지 않으면 모두 지운다.
    app.delete('/api/v1/browser/history', (c) => run(c, () => browser.history.forget(c.req.query('url'))))
    app.post('/api/v1/browser/reopen', (c) => run(c, () => ({ page: browser.reopen() ?? null })))
    app.put('/api/v1/browser/search', async (c) => {
      const body = BrowserSearchSet.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: '모르는 검색 사이트다.' } satisfies ApiError, 400)
      return run(c, () => void (browser.search = body.data.engine))
    })
    app.post('/api/v1/browser/downloads/:id', async (c) => {
      const body = BrowserDownloadAct.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '할 수 없는 일이다.' } satisfies ApiError, 400)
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
        return c.json({ code: 'bad_request', message: '가져올 것을 고른다.' } satisfies ApiError, 400)
      return run(c, () => importer.run(body.data))
    })
    app.post(`${base}/file`, bodyLimit({ maxSize: MAX_COOKIE_FILE }), async (c) => {
      const body = BrowserImportFile.safeParse(await c.req.json().catch(() => null))
      if (!body.success) return c.json({ code: 'bad_request', message: '파일이 필요하다.' } satisfies ApiError, 400)
      return run(c, () => importer.file(body.data.text, body.data.into))
    })
  }
  if (picker) {
    // 연결을 끊으면 고르기도 끝난다.
    app.post(`${pages}/:id/pick`, async (c) => {
      const body = BrowserPickStart.safeParse(await c.req.json().catch(() => ({})))
      if (!body.success) return c.json({ code: 'bad_request', message: '잘못된 요청이다.' } satisfies ApiError, 400)
      return run(c, async () => ({
        element: (await picker.pick(id(c), c.req.raw.signal, body.data.copy)) ?? null,
      }))
    })
    app.post(`${pages}/:id/pick/step`, async (c) => {
      const body = BrowserPickStep.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: '옮길 요소가 필요하다.' } satisfies ApiError, 400)
      return run(c, async () => ({ element: (await picker.step(id(c), body.data)) ?? null }))
    })
    app.put(`${pages}/:id/marks`, async (c) => {
      const body = BrowserMarks.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: '붙일 번호가 잘못됐다.' } satisfies ApiError, 400)
      return run(c, () => picker.mark(id(c), body.data.marks))
    })
  }
  const away = phone?.picker
  if (away) {
    app.post(`${pages}/:id/pick/at`, async (c) => {
      const body = BrowserPickAt.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: '누른 자리가 필요하다.' } satisfies ApiError, 400)
      return run(c, async () => ({ element: (await away.at(pageId(c), body.data)) ?? null }))
    })
    app.post(`${pages}/:id/pick/step`, async (c) => {
      const body = BrowserPickStep.safeParse(await c.req.json().catch(() => null))
      if (!body.success)
        return c.json({ code: 'bad_request', message: '옮길 요소가 필요하다.' } satisfies ApiError, 400)
      return run(c, async () => ({ element: (await away.step(pageId(c), body.data)) ?? null }))
    })
  }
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
    return run(c, () => agents.take(id(c), !!phone || body.data.remote === true))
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
    return run(c, () => agents.answer(id(c), body.data.ask, body.data.allow, !!phone))
  })
  app.delete(spaces, (c) => run(c, () => agents.finish(id(c))))
}
