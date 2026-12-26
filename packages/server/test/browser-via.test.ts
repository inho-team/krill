import { expect, test } from 'vitest'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

// localhost of a remote worktree opens on that device.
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

test('only localhost opened from a worktree on another device opens on that device', () => {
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

test("even Pitter's port number opens on another device, because there it belongs to that device", () => {
  const t = rig()
  t.service.openMine('localhost:47800', { host: 'h2' })
  expect(() => t.service.openMine('localhost:47800', { host: 'h1' })).toThrow(/port/i)
  expect(t.fake.events.allows('http://localhost:47800/x', true)).toBe(true)
  expect(t.fake.events.allows('http://localhost:47800/x')).toBe(false)
  // A request that does not go through a device is still blocked.
  expect(t.fake.events.allows('http://my-mac.local:47800/x', true)).toBe(false)
})

test('recreates the page when the address bar enters or leaves localhost', () => {
  const t = rig()
  t.service.openMine('https://a.example/', { host: 'h2' })
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'localhost:3000', true, 'h2')
  expect(t.fake.calls).toEqual(['close me-p1', 'open me-p1 user http://localhost:3000/ via h2'])
  expect(t.page()?.via).toBe('h2')
  t.fake.calls.length = 0
  // Within localhost it stays on the device being viewed even when the worktree changes.
  t.service.navigate('me-p1', 'localhost:4000', true, 'h3')
  expect(t.fake.calls).toEqual(['navigate me-p1 http://localhost:4000/'])
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'https://b.example/', true, 'h2')
  expect(t.fake.calls).toEqual(['close me-p1', 'open me-p1 user https://b.example/'])
  expect(t.page()?.via).toBeUndefined()
})

test('choosing this computer does not go back while within localhost', async () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  await t.service.act('me-p1', { do: 'via', host: null })
  expect(t.fake.calls.at(-1)).toBe('open me-p1 user http://localhost:3000/')
  t.service.navigate('me-p1', 'localhost:3000/b', true, 'h2')
  expect(t.page()?.via).toBeUndefined()
  await t.service.act('me-p1', { do: 'via', host: 'h2' })
  expect(t.page()?.via).toBe('h2')
  t.service.navigate('me-p1', 'https://a.example/', true)
  await expect(t.service.act('me-p1', { do: 'via', host: 'h2' })).rejects.toThrow(/device/i)
})

test('a page that moved to another site to log in is read again in that session', () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  t.fake.events.state('me-p1', { url: 'https://login.example/' })
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'https://login.example/')
  expect(t.fake.calls).toEqual(['navigate me-p1 https://login.example/'])
})

test('a new window follows the device of the page that opened it, and an outside link opened in a new tab opens on this computer', async () => {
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

test('the device stays after an app restart or after restoring a closed tab', () => {
  const t = rig()
  t.service.openMine('localhost:47800', { host: 'h2' })
  const again = rig(t.settings)
  expect(again.page()).toMatchObject({ via: 'h2', sleeping: true })
  again.service.reload('me-p1')
  expect(again.fake.calls.at(-1)).toBe('open me-p1 user http://localhost:47800/ via h2')
  again.service.closePage('me-p1')
  expect(again.service.reopen()).toMatchObject({ via: 'h2' })
})
