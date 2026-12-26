import { expect, test, vi } from 'vitest'
import { BrowserHistory } from '../src/browser/browser-history.js'
import { BrowserService } from '../src/browser/browser.js'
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

test('zoom is remembered per site and shows in other tabs of the same site', async () => {
  const t = rig()
  t.service.openMine('https://a.example/1')
  t.service.openMine('https://a.example/2')
  t.service.openMine('https://b.example/')
  await t.service.act('me-p1', { do: 'zoom', to: 'in' })
  await t.service.act('me-p1', { do: 'zoom', to: 'in' })
  expect(t.fake.calls.slice(-2)).toEqual(['display me-p1 {"zoom":125}', 'display me-p2 {"zoom":125}'])
  expect([1, 2, 3].map((n) => page(t.service, `me-p${n}`)?.zoom)).toEqual([125, 125, undefined])
  expect(t.fake.events.displayOf('https://a.example/x').zoom).toBe(125)
  // Moving to another site uses the ratio of that site.
  t.fake.events.state('me-p1', { url: 'https://b.example/' })
  expect(page(t.service)?.zoom).toBeUndefined()
  // It stays after a restart.
  expect(rig(t.settings).fake.events.displayOf('https://a.example/').zoom).toBe(125)
  await t.service.act('me-p2', { do: 'zoom', to: 'reset' })
  expect(t.settings.get('browser.zoom')).toEqual({})
  for (let i = 0; i < 30; i++) await t.service.act('me-p2', { do: 'zoom', to: 'out' })
  expect(page(t.service, 'me-p2')?.zoom).toBe(25)
})

test('tells about a blocked new window, and opens it as a new tab when Open is chosen', async () => {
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

test('a link or search from the context menu becomes a new tab, and Pitter ports are not opened', () => {
  const t = rig()
  t.service.openMine('https://a.example/')
  t.fake.events.openFrom('me-p1', { url: 'https://b.example/' }, true)
  expect(page(t.service, 'me-p2')).toMatchObject({ background: true, openerId: 'me-p1' })
  t.service.search = 'bing'
  t.fake.events.openFrom('me-p1', { search: 'sky & land' }, false)
  expect(page(t.service, 'me-p3')?.url).toBe(`https://www.bing.com/search?q=${encodeURIComponent('sky & land')}`)
  t.fake.events.openFrom('me-p1', { url: 'http://127.0.0.1:47800/' }, false)
  expect(t.service.snapshot().pages).toHaveLength(3)
})

test('reopens closed tabs starting from the last one', () => {
  const t = rig()
  for (const u of ['https://a.example/', 'https://b.example/', 'about:blank']) t.service.openMine(u)
  for (const n of [1, 2, 3]) t.service.closePage(`me-p${n}`)
  expect(t.service.reopen()?.url).toBe('https://b.example/')
  expect(t.service.reopen()?.url).toBe('https://a.example/')
  expect(t.service.reopen()).toBeUndefined()
})

test('removes a download only from the list, and not while it is being received', () => {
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

test('history keeps only pages that opened, not agent spaces or addresses that failed to open', () => {
  const t = rig()
  t.service.openMine('https://a.example/')
  t.fake.events.state('me-p1', { url: 'https://a.example/home' })
  expect(t.service.history.find('', 9)).toEqual([])
  t.fake.events.state('me-p1', { title: 'Home', loading: false })
  // A reload or a late title is not a new visit.
  t.fake.events.state('me-p1', { loading: true })
  t.fake.events.state('me-p1', { loading: false })
  t.fake.events.state('me-p1', { title: 'Our home' })
  expect(t.service.history.find('', 9)).toMatchObject([{ url: 'https://a.example/home', title: 'Our home', count: 1 }])
  t.service.navigate('me-p1', 'https://dead.example/')
  t.fake.events.state('me-p1', { error: { code: -105, text: 'ERR' } })
  t.fake.events.state('me-p1', { loading: false })
  const { id } = t.service.createSpace('Research')
  const p = t.service.openPage(id, 'https://agent.example/')
  t.fake.events.state(p.id, { loading: false, title: 'secret' })
  expect(t.service.history.find('', 9)).toHaveLength(1)
})

test('history search puts address matches and frequent visits first, and saves without the part holding a password', () => {
  vi.useFakeTimers()
  try {
    const { store, settings } = rig()
    let now = 0
    const h = new BrowserHistory(store, () => ++now)
    h.visit('https://user:pw@docs.example/guide', 'Guide')
    h.visit('https://news.example/docs', 'News')
    h.visit('https://news.example/docs', '')
    h.visit('about:blank', 'blank')
    expect(h.find('docs', 9).map((v) => v.url)).toEqual(['https://docs.example/guide', 'https://news.example/docs'])
    expect(h.find('News news', 9)).toMatchObject([{ title: 'News', count: 2 }])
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

test('color scheme and fit to width are remembered per site, and the default zoom is used for sites without a setting', async () => {
  const t = rig()
  t.service.openMine('https://a.example/1')
  t.service.openMine('https://b.example/')
  await t.service.act('me-p1', { do: 'scheme', to: 'dark' })
  await t.service.act('me-p1', { do: 'fit', on: true })
  expect(page(t.service)).toMatchObject({ scheme: 'dark', fit: true })
  expect(page(t.service, 'me-p2')).not.toHaveProperty('scheme')
  expect(rig(t.settings).fake.events.displayOf('https://a.example/2')).toEqual({ zoom: 100, scheme: 'dark', fit: true })
  await t.service.act('me-p2', { do: 'zoom', to: 'in' })
  t.service.setPrefs({ zoom: 110 })
  // Sites that became equal to the default now follow the default.
  expect(t.settings.get('browser.zoom')).toEqual({})
  expect(page(t.service)?.zoom).toBe(110)
  await t.service.act('me-p1', { do: 'zoom', to: 'out' })
  expect(t.settings.get('browser.zoom')).toEqual({ 'a.example': 100 })
  await t.service.act('me-p1', { do: 'zoom', to: 'reset' })
  expect(page(t.service)?.zoom).toBe(110)
  await t.service.act('me-p1', { do: 'scheme', to: null })
  await t.service.act('me-p1', { do: 'fit', on: false })
  expect(t.settings.get('browser.look')).toEqual({})
})

test('home accepts only an address that can be opened', () => {
  const t = rig()
  t.service.setPrefs({ home: ' a.example ' })
  expect(t.service.snapshot().prefs).toMatchObject({ home: 'https://a.example/', zoom: 100 })
  expect(() => t.service.setPrefs({ home: 'http://127.0.0.1:47800/' })).toThrow(
    expect.objectContaining({ code: 'blocked_url' }),
  )
  t.service.setPrefs({ home: '' })
  expect(t.service.prefs.home).toBe('')
})

test('a permission answer stays per site, and it asks again once forgotten', () => {
  const t = rig()
  const { events } = t.fake
  events.remember('https://a.example', ['camera', 'microphone'], true)
  events.remember('https://a.example', ['app:zoommtg'], true)
  expect(rig(t.settings).fake.events.answered('https://a.example', 'camera')).toBe(true)
  expect(events.answered('https://b.example', 'camera')).toBeUndefined()
  t.service.permit({ origin: 'https://a.example', kind: 'camera', allow: false })
  t.service.permit({ origin: 'https://a.example', kind: 'microphone', allow: null })
  expect(t.service.sitePermissions()).toEqual([
    { origin: 'https://a.example', answers: { camera: false, 'app:zoommtg': true } },
  ])
  for (const bad of [
    { origin: 'https://a.example/x', kind: 'camera' },
    { origin: 'https://a.example', kind: 'usb' },
    { origin: 'file://', kind: 'camera' },
  ])
    expect(() => t.service.permit({ ...bad, allow: true })).toThrow(expect.objectContaining({ code: 'bad_request' }))
})

test('accepts only icons of open tabs or history, and clears them on moving to another site', async () => {
  const t = rig()
  t.service.openMine('https://a.example/')
  t.fake.events.state('me-p1', { loading: false })
  t.fake.events.state('me-p1', { icon: 'javascript:alert(1)' })
  expect(page(t.service)?.icon).toBeUndefined()
  t.fake.events.state('me-p1', { icon: 'https://a.example/i.png' })
  expect(page(t.service)?.icon).toBe('https://a.example/i.png')
  expect(await t.service.icon('https://a.example/i.png')).toMatchObject({ type: 'image/png' })
  expect(await t.service.icon('http://192.168.0.1/')).toBeUndefined()
  t.fake.events.state('me-p1', { url: 'https://a.example/2' })
  expect(page(t.service)?.icon).toBeDefined()
  t.fake.events.state('me-p1', { url: 'https://b.example/' })
  expect(page(t.service)?.icon).toBeUndefined()
  // Those in the history are accepted even after closing.
  expect(await t.service.icon('https://a.example/i.png')).toBeDefined()
})

test('frequent places have one entry per site, and old ones move back', () => {
  const { store } = rig()
  let now = 0
  const h = new BrowserHistory(store, () => now)
  for (let i = 0; i < 3; i++) h.visit('https://old.example/', '')
  now = 60 * 24 * 60 * 60 * 1000
  h.visit('https://www.new.example/a', '')
  h.visit('https://new.example/b', '')
  h.visit('https://new.example/b', '')
  expect(h.top(9).map((v) => v.url)).toEqual(['https://new.example/b', 'https://old.example/'])
})

test('opens an unloaded tab when viewed again and restores the chosen screen size and sound', async () => {
  const t = rig()
  t.service.openMine('https://a.example/')
  t.fake.events.state('me-p1', {
    title: 'A',
    loading: false,
    view: 'tablet',
    muted: true,
    devtools: true,
    audible: true,
  })
  t.fake.events.napped('me-p1')
  const napped = page(t.service)
  expect(napped).toMatchObject({ sleeping: true, title: 'A', view: 'tablet', muted: true })
  expect(napped).not.toHaveProperty('devtools')
  expect(napped).not.toHaveProperty('audible')
  t.fake.calls.length = 0
  t.service.reload('me-p1')
  expect(t.fake.calls).toEqual([
    'open me-p1 user https://a.example/',
    'act me-p1 {"do":"view","id":"tablet"}',
    'act me-p1 {"do":"mute","on":true}',
  ])
  expect(page(t.service)).not.toHaveProperty('sleeping')
})

test('opens separately per profile, remembers it with the tab, and a new window follows the tab that opened it', async () => {
  const t = rig()
  const work = t.service.createProfile('Work')
  t.service.openMine('https://a.example/')
  t.service.switchProfile('me-p1', work.id)
  expect(t.fake.calls.slice(-2)).toEqual(['close me-p1', `open me-p1 user https://a.example/ in ${work.id}`])
  expect(page(t.service)).toMatchObject({ profile: work.id, loading: true })
  expect(t.fake.events.popup('me-p1', 'https://b.example/', false)).toBe('me-p2')
  t.fake.events.openFrom('me-p1', { url: 'https://c.example/' }, true)
  expect([2, 3].map((n) => page(t.service, `me-p${n}`)?.profile)).toEqual([work.id, work.id])
  t.service.openMine('https://d.example/')
  // The same profile after a restart.
  const again = rig(t.settings)
  expect(again.service.snapshot().pages.map((p) => p.profile)).toEqual([work.id, work.id, work.id, undefined])
  // A closed tab comes back in that profile too.
  t.service.closePage('me-p2')
  expect(t.service.reopen()?.profile).toBe(work.id)
  // Deleting a profile closes its tabs too.
  t.service.setPrefs({ profile: work.id, project: { id: 'h/r', profile: work.id } })
  await t.service.deleteProfile(work.id)
  expect(t.service.snapshot().pages.map((p) => p.url)).toEqual(['https://d.example/'])
  expect(t.fake.calls.at(-1)).toBe(`drop profile ${work.id}`)
  expect(t.service.prefs).toMatchObject({ profile: 'default', projects: {} })
  expect(t.service.reopen()).toBeUndefined()
  expect(() => t.service.switchProfile('me-p4', 'gone')).toThrow(expect.objectContaining({ code: 'bad_request' }))
})

test('the profile of a new tab is decided by the project choice, then the unit of separation, then the default', () => {
  const t = rig()
  const at = (n: string) => ({ project: { id: 'h/r', name: 'App' }, worktree: { id: `h/${n}`, name: `App · ${n}` } })
  const opened = (n: string) => {
    const { profile } = t.service.openMine('https://a.example/', at(n))
    return t.service.profiles.find((p) => p.id === profile)?.name
  }
  const side = t.service.createProfile('Side job')
  expect(opened('x')).toBeUndefined()
  t.service.setPrefs({ profile: side.id })
  expect(opened('x')).toBe('Side job')
  t.service.setPrefs({ scope: 'project' })
  expect([opened('x'), opened('y')]).toEqual(['App', 'App'])
  t.service.setPrefs({ scope: 'worktree' })
  expect([opened('x'), opened('y'), opened('x')]).toEqual(['App · x', 'App · y', 'App · x'])
  expect(t.service.profiles).toHaveLength(4)
  t.service.setPrefs({ project: { id: 'h/r', profile: side.id } })
  expect(opened('x')).toBe('Side job')
  t.service.setPrefs({ project: { id: 'h/r', profile: null } })
  expect(opened('x')).toBe('App · x')
  // With no worktree chosen, it is the profile chosen for new tabs.
  expect(t.service.openMine('https://a.example/').profile).toBe(side.id)
})
