import { UNLOCK_HEADER, type BrowserMine, type BrowserPage, type PageAsk } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { RequestFailed } from '../src/connection/api'
import { myTabs } from '../src/connection/my-tabs'
import { askAnswer, askedBy, familyOf, isBlank, placeOf, tabProblem, tabRows } from '../src/state/my-tabs'

const page = (id: string, over: Partial<BrowserPage> = {}): BrowserPage => ({
  id,
  url: `https://${id}.example/`,
  title: id,
  loading: false,
  canGoBack: false,
  ...over,
})
const mine = (pages: BrowserPage[], here: string[] = []): BrowserMine => ({ available: true, pages, here })

test('tabs this phone uses come first, and tabs other phones use are told apart', () => {
  const rows = tabRows(mine([page('a'), page('b', { remote: true }), page('c', { remote: true })], ['c']))
  expect(rows.map((r) => [r.page.id, r.here, r.elsewhere])).toEqual([
    ['c', true, false],
    ['a', false, false],
    ['b', false, true],
  ])
})

test("the tab screen shows together only this phone's windows among those opened from the tab", () => {
  const pages = [page('a'), page('b', { openerId: 'a' }), page('c', { openerId: 'b' }), page('d', { openerId: 'x' })]
  const ids = (here: string[]) => familyOf(mine(pages, here), 'a').map((p) => p.id)
  expect(ids(['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c'])
  expect(ids(['a', 'c'])).toEqual(['a', 'c'])
  expect(ids([])).toEqual([])
})

test('writes the location of an empty tab and a preview', () => {
  expect(isBlank(page('a', { url: 'about:blank' }))).toBe(true)
  expect(placeOf(page('a', { url: 'about:blank' }))).toBe('')
  expect(placeOf(page('a'))).toBe('a.example')
  expect(askedBy('https://bank.example')).toBe('bank.example')
  expect(askedBy('null')).toBeUndefined()
})

test('sends only the answer each question needs, and leaves out typed text and passwords on cancel', () => {
  const given = { text: 'text', user: 'me', password: 'pw' }
  const at = { id: 'q', from: 'https://a.example' }
  const prompt: PageAsk = { ...at, kind: 'prompt', text: '?', value: '' }
  const auth: PageAsk = { ...at, kind: 'auth' }
  expect(askAnswer({ ...at, kind: 'confirm', text: '?' }, true, given)).toEqual({ do: 'answer', id: 'q', ok: true })
  expect(askAnswer(prompt, true, given)).toEqual({ do: 'answer', id: 'q', ok: true, text: 'text' })
  expect(askAnswer(auth, true, given)).toEqual({ do: 'answer', id: 'q', ok: true, user: 'me', password: 'pw' })
  expect(askAnswer(auth, false, given)).toEqual({ do: 'answer', id: 'q', ok: false })
})

test('turns known errors into wording keys', () => {
  const said = (code: string) => tabProblem((k) => k, new RequestFailed('refused', undefined, code))
  expect(said('page_closed')).toBe('mine.fail.gone')
  expect(said('blocked_url')).toBe('browser.fail.url')
  expect(said('limit_reached')).toBe('mine.fail.limit')
  expect(said('other')).toBe('browser.fail.other')
})

test('includes the unlock token only in requests that need it', async () => {
  const seen: { at: string; unlock: string | null; body: unknown }[] = []
  const api = myTabs(
    (async (url: string, init: RequestInit = {}) => {
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      const at = `${init.method ?? 'GET'} ${new URL(url).pathname}`
      seen.push({ at, unlock: new Headers(init.headers).get(UNLOCK_HEADER), body })
      return new Response(JSON.stringify({ ok: true, page: page('a'), ...mine([]) }))
    }) as never,
    { origin: 'https://mac.example', token: 't' } as never,
  )
  await api.open('tk', 'weather')
  await api.take('tk', 'a')
  await api.navigate('a', 'example.com')
  await api.giveBack('a')
  await api.close('a')
  expect(seen).toEqual([
    { at: 'POST /api/v1/browser/mine', unlock: 'tk', body: { url: 'weather', typed: true } },
    { at: 'POST /api/v1/browser/mine/a/take', unlock: 'tk', body: undefined },
    { at: 'POST /api/v1/browser/pages/a/navigate', unlock: null, body: { url: 'example.com', typed: true } },
    { at: 'POST /api/v1/browser/mine/a/return', unlock: null, body: undefined },
    { at: 'DELETE /api/v1/browser/mine/a', unlock: null, body: undefined },
  ])
})
