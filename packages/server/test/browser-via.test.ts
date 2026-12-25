import { expect, test } from 'vitest'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

// 원격 워크트리의 localhost는 그 기기에서 연다.
function rig(settings = new Map<string, unknown>()) {
  const fake = fakeBrowser()
  const service = new BrowserService({
    store: {
      getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
      setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
    },
    host: fake.host,
    pitterPorts: () => [47800],
    routes: {
      remote: (id) => id === 'h2' || id === 'h3',
      at: async () => ({ port: 1, user: 'u', password: 'p', failed: () => undefined }),
    },
  })
  const page = (id = 'me-p1') => service.snapshot().pages.find((p) => p.id === id)
  return { fake, service, settings, page }
}

test('다른 기기의 워크트리에서 연 localhost만 그 기기에서 연다', () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  t.service.openMine('http://0.0.0.0:3000/a', { host: 'h2' })
  t.service.openMine('https://a.example/', { host: 'h2' })
  t.service.openMine('localhost:3000', { host: 'h1' })
  expect(t.fake.calls).toEqual([
    'open me-p1 user http://localhost:3000/ via h2',
    'open me-p2 user http://localhost:3000/a via h2',
    'open me-p3 user https://a.example/',
    'open me-p4 user http://localhost:3000/',
  ])
})

test('Pitter의 포트 번호도 다른 기기에서는 그 기기의 것이라 연다', () => {
  const t = rig()
  t.service.openMine('localhost:47800', { host: 'h2' })
  expect(() => t.service.openMine('localhost:47800', { host: 'h1' })).toThrow(/포트/)
  expect(t.fake.events.allows('http://localhost:47800/x', true)).toBe(true)
  expect(t.fake.events.allows('http://localhost:47800/x')).toBe(false)
  // 기기를 거치지 않는 요청은 그대로 막는다.
  expect(t.fake.events.allows('http://my-mac.local:47800/x', true)).toBe(false)
})

test('주소 줄로 localhost에 들어가고 나갈 때 페이지를 새로 만든다', () => {
  const t = rig()
  t.service.openMine('https://a.example/', { host: 'h2' })
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'localhost:3000', true, 'h2')
  expect(t.fake.calls).toEqual(['close me-p1', 'open me-p1 user http://localhost:3000/ via h2'])
  expect(t.page()?.via).toBe('h2')
  t.fake.calls.length = 0
  // localhost 안에서는 워크트리를 바꿔도 보던 기기에 머문다.
  t.service.navigate('me-p1', 'localhost:4000', true, 'h3')
  expect(t.fake.calls).toEqual(['navigate me-p1 http://localhost:4000/'])
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'https://b.example/', true, 'h2')
  expect(t.fake.calls).toEqual(['close me-p1', 'open me-p1 user https://b.example/'])
  expect(t.page()?.via).toBeUndefined()
})

test('이 컴퓨터를 고르면 localhost 안에서 되돌아가지 않는다', async () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  await t.service.act('me-p1', { do: 'via', host: null })
  expect(t.fake.calls.at(-1)).toBe('open me-p1 user http://localhost:3000/')
  t.service.navigate('me-p1', 'localhost:3000/b', true, 'h2')
  expect(t.page()?.via).toBeUndefined()
  await t.service.act('me-p1', { do: 'via', host: 'h2' })
  expect(t.page()?.via).toBe('h2')
  t.service.navigate('me-p1', 'https://a.example/', true)
  await expect(t.service.act('me-p1', { do: 'via', host: 'h2' })).rejects.toThrow(/기기/)
})

test('로그인하러 다른 사이트로 옮겨 간 페이지는 그 세션에서 다시 읽는다', () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  t.fake.events.state('me-p1', { url: 'https://login.example/' })
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'https://login.example/')
  expect(t.fake.calls).toEqual(['navigate me-p1 https://login.example/'])
})

test('새 창은 연 페이지의 기기를 따르고, 새 탭으로 연 바깥 링크는 이 컴퓨터에서 연다', async () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  const id = t.fake.events.popup('me-p1', 'https://login.example/', false)!
  expect(t.page(id)?.via).toBe('h2')
  t.fake.events.openFrom('me-p1', { url: 'http://localhost:4000/' }, false)
  t.fake.events.openFrom('me-p1', { url: 'https://a.example/' }, false)
  expect(t.fake.calls.slice(-2)).toEqual([
    'open me-p3 user http://localhost:4000/ via h2',
    'open me-p4 user https://a.example/',
  ])
  t.fake.events.state('me-p1', { icon: 'http://localhost:3000/i.png' })
  await t.service.icon('http://localhost:3000/i.png')
  expect(t.fake.calls.at(-1)).toBe('icon http://localhost:3000/i.png via h2')
})

test('기기는 앱을 다시 켜거나 닫은 탭을 되살려도 남는다', () => {
  const t = rig()
  t.service.openMine('localhost:47800', { host: 'h2' })
  const again = rig(t.settings)
  expect(again.page()).toMatchObject({ via: 'h2', sleeping: true })
  again.service.reload('me-p1')
  expect(again.fake.calls.at(-1)).toBe('open me-p1 user http://localhost:47800/ via h2')
  again.service.closePage('me-p1')
  expect(again.service.reopen()).toMatchObject({ via: 'h2' })
})
