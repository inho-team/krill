import { expect, test, vi } from 'vitest'
import { BrowserHistory } from '../src/browser-history.js'
import { BrowserService } from '../src/browser.js'
import { fakeBrowser } from './fake-browser.js'

function rig(settings = new Map<string, unknown>()) {
  const fake = fakeBrowser()
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
  }
  const service = new BrowserService({ store, host: fake.host, pitterPorts: () => [47800] })
  return { fake, service, settings, store }
}
const page = (s: BrowserService, id = 'me-p1') => s.snapshot().pages.find((p) => p.id === id)

test('확대는 사이트마다 기억하고 같은 사이트의 다른 탭에도 보인다', async () => {
  const t = rig()
  t.service.openMine('https://a.example/1')
  t.service.openMine('https://a.example/2')
  t.service.openMine('https://b.example/')
  await t.service.act('me-p1', { do: 'zoom', to: 'in' })
  await t.service.act('me-p1', { do: 'zoom', to: 'in' })
  expect(t.fake.calls.at(-1)).toBe('zoom me-p1 125')
  expect([1, 2, 3].map((n) => page(t.service, `me-p${n}`)?.zoom)).toEqual([125, 125, undefined])
  expect(t.fake.events.zoomOf('https://a.example/x')).toBe(125)
  // 다른 사이트로 옮기면 그 사이트의 비율이다.
  t.fake.events.state('me-p1', { url: 'https://b.example/' })
  expect(page(t.service)?.zoom).toBeUndefined()
  // 다시 켜도 남는다.
  expect(rig(t.settings).fake.events.zoomOf('https://a.example/')).toBe(125)
  await t.service.act('me-p2', { do: 'zoom', to: 'reset' })
  expect(t.settings.get('browser.zoom')).toEqual({})
  for (let i = 0; i < 30; i++) await t.service.act('me-p2', { do: 'zoom', to: 'out' })
  expect(page(t.service, 'me-p2')?.zoom).toBe(25)
})

test('막은 새 창은 알리고, 열기를 고르면 새 탭으로 연다', async () => {
  const t = rig()
  t.service.openMine('https://a.example/')
  t.fake.events.blocked('me-p1', 'javascript:alert(1)')
  expect(page(t.service)?.blocked).toBeUndefined()
  t.fake.events.blocked('me-p1', 'https://pop.example/')
  expect(page(t.service)?.blocked).toBe('https://pop.example/')
  await t.service.act('me-p1', { do: 'popup', open: true })
  expect(page(t.service)?.blocked).toBeUndefined()
  expect(page(t.service, 'me-p2')).toMatchObject({ url: 'https://pop.example/', openerId: 'me-p1' })
  t.fake.events.blocked('me-p1', 'https://pop.example/')
  await t.service.act('me-p1', { do: 'popup', open: false })
  expect(t.service.snapshot().pages).toHaveLength(2)
})

test('우클릭 메뉴의 링크와 검색은 새 탭이 되고, Pitter 포트는 열지 않는다', () => {
  const t = rig()
  t.service.openMine('https://a.example/')
  t.fake.events.openFrom('me-p1', { url: 'https://b.example/' }, true)
  expect(page(t.service, 'me-p2')).toMatchObject({ background: true, openerId: 'me-p1' })
  t.service.search = 'bing'
  t.fake.events.openFrom('me-p1', { search: '하늘 & 땅' }, false)
  expect(page(t.service, 'me-p3')?.url).toBe(`https://www.bing.com/search?q=${encodeURIComponent('하늘 & 땅')}`)
  t.fake.events.openFrom('me-p1', { url: 'http://127.0.0.1:47800/' }, false)
  expect(t.service.snapshot().pages).toHaveLength(3)
})

test('닫은 탭을 마지막 것부터 다시 연다', () => {
  const t = rig()
  for (const u of ['https://a.example/', 'https://b.example/', 'about:blank']) t.service.openMine(u)
  for (const n of [1, 2, 3]) t.service.closePage(`me-p${n}`)
  expect(t.service.reopen()?.url).toBe('https://b.example/')
  expect(t.service.reopen()?.url).toBe('https://a.example/')
  expect(t.service.reopen()).toBeUndefined()
})

test('받은 파일은 목록에서만 지우고, 받는 중에는 지우지 않는다', () => {
  const t = rig()
  const file = { id: 'd1', name: 'a.zip', received: 1, total: 2, state: 'active' as const }
  t.fake.events.downloads([file])
  expect(t.service.snapshot().downloads).toEqual([file])
  expect(() => t.service.download('d1', 'clear')).toThrow(expect.objectContaining({ code: 'busy' }))
  t.service.download('d1', 'cancel')
  expect(t.fake.calls.at(-1)).toBe('download d1 cancel')
  t.fake.events.downloads([{ ...file, state: 'cancelled' }])
  t.service.download('d1', 'clear')
  t.fake.events.downloads([{ ...file, state: 'cancelled' }])
  expect(t.service.snapshot().downloads).toEqual([])
  expect(() => t.service.download('d9', 'reveal')).toThrow(expect.objectContaining({ code: 'request_gone' }))
})

test('방문 기록은 연 페이지만 남기고, 에이전트 공간과 열지 못한 주소는 남기지 않는다', () => {
  const t = rig()
  t.service.openMine('https://a.example/')
  t.fake.events.state('me-p1', { url: 'https://a.example/home' })
  expect(t.service.history.find('', 9)).toEqual([])
  t.fake.events.state('me-p1', { title: '집', loading: false })
  // 새로고침과 늦은 제목은 새 방문이 아니다.
  t.fake.events.state('me-p1', { loading: true })
  t.fake.events.state('me-p1', { loading: false })
  t.fake.events.state('me-p1', { title: '우리 집' })
  expect(t.service.history.find('', 9)).toMatchObject([{ url: 'https://a.example/home', title: '우리 집', count: 1 }])
  t.service.navigate('me-p1', 'https://dead.example/')
  t.fake.events.state('me-p1', { error: { code: -105, text: 'ERR' } })
  t.fake.events.state('me-p1', { loading: false })
  const { id } = t.service.createSpace('조사')
  const p = t.service.openPage(id, 'https://agent.example/')
  t.fake.events.state(p.id, { loading: false, title: '비밀' })
  expect(t.service.history.find('', 9)).toHaveLength(1)
})

test('기록 찾기는 주소가 맞는 것, 자주 간 것 순서이고 암호가 든 부분은 빼고 저장한다', () => {
  vi.useFakeTimers()
  try {
    const { store, settings } = rig()
    let now = 0
    const h = new BrowserHistory(store, () => ++now)
    h.visit('https://user:pw@docs.example/guide', '안내')
    h.visit('https://news.example/docs', '소식')
    h.visit('https://news.example/docs', '')
    h.visit('about:blank', '빈')
    expect(h.find('docs', 9).map((v) => v.url)).toEqual(['https://docs.example/guide', 'https://news.example/docs'])
    expect(h.find('소식 news', 9)).toMatchObject([{ title: '소식', count: 2 }])
    expect(settings.has('browser.history')).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(JSON.stringify(settings.get('browser.history'))).not.toContain('pw')
    expect(new BrowserHistory(store).find('', 9)).toHaveLength(2)
    h.forget('https://docs.example/guide')
    expect(settings.get('browser.history')).toHaveLength(1)
    h.forget()
    expect(settings.get('browser.history')).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})
