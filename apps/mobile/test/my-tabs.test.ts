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

test('이 폰이 쓰는 탭이 앞에 오고, 다른 폰이 쓰는 탭을 구분한다', () => {
  const rows = tabRows(mine([page('a'), page('b', { remote: true }), page('c', { remote: true })], ['c']))
  expect(rows.map((r) => [r.page.id, r.here, r.elsewhere])).toEqual([
    ['c', true, false],
    ['a', false, false],
    ['b', false, true],
  ])
})

test('탭 화면은 그 탭에서 이어 열린 새 창 가운데 이 폰의 것만 함께 보인다', () => {
  const pages = [page('a'), page('b', { openerId: 'a' }), page('c', { openerId: 'b' }), page('d', { openerId: 'x' })]
  const ids = (here: string[]) => familyOf(mine(pages, here), 'a').map((p) => p.id)
  expect(ids(['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c'])
  expect(ids(['a', 'c'])).toEqual(['a', 'c'])
  expect(ids([])).toEqual([])
})

test('빈 탭과 미리보기의 자리를 적는다', () => {
  expect(isBlank(page('a', { url: 'about:blank' }))).toBe(true)
  expect(placeOf(page('a', { url: 'about:blank' }))).toBe('')
  expect(placeOf(page('a'))).toBe('a.example')
  expect(askedBy('https://bank.example')).toBe('bank.example')
  expect(askedBy('null')).toBeUndefined()
})

test('물음마다 필요한 답만 보내고, 취소하면 적은 글과 비밀번호를 싣지 않는다', () => {
  const given = { text: '글', user: 'me', password: 'pw' }
  const at = { id: 'q', from: 'https://a.example' }
  const prompt: PageAsk = { ...at, kind: 'prompt', text: '?', value: '' }
  const auth: PageAsk = { ...at, kind: 'auth' }
  expect(askAnswer({ ...at, kind: 'confirm', text: '?' }, true, given)).toEqual({ do: 'answer', id: 'q', ok: true })
  expect(askAnswer(prompt, true, given)).toEqual({ do: 'answer', id: 'q', ok: true, text: '글' })
  expect(askAnswer(auth, true, given)).toEqual({ do: 'answer', id: 'q', ok: true, user: 'me', password: 'pw' })
  expect(askAnswer(auth, false, given)).toEqual({ do: 'answer', id: 'q', ok: false })
})

test('아는 오류는 우리말 열쇠로 바꾼다', () => {
  const said = (code: string) => tabProblem((k) => k, new RequestFailed('refused', undefined, code))
  expect(said('page_closed')).toBe('mine.fail.gone')
  expect(said('blocked_url')).toBe('browser.fail.url')
  expect(said('limit_reached')).toBe('mine.fail.limit')
  expect(said('other')).toBe('browser.fail.other')
})

test('잠금을 푼 표는 필요한 요청에만 싣는다', async () => {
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
