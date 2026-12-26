import type { BrowserSnapshot } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

function rig(saved: string[] = []) {
  const fake = fakeBrowser()
  const settings = new Map<string, unknown>([['browser.tabs', saved]])
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, v),
  }
  const service = new BrowserService({ store, host: fake.host, pitterPorts: () => [47800] })
  const seen: BrowserSnapshot[] = []
  service.on('pages', (s: BrowserSnapshot) => seen.push(s))
  return { fake, service, settings, store, seen }
}
const code = (c: string) => expect.objectContaining({ code: c })

test('counts reloads, so a screen that misses the loading state still knows it was redrawn', () => {
  const { service, fake } = rig()
  service.openMine('localhost:5173')
  fake.events.state('me-p1', { loading: false })
  expect(service.snapshot().pages[0]).not.toHaveProperty('loads')
  fake.events.state('me-p1', { loading: true })
  fake.events.state('me-p1', { loading: true })
  fake.events.state('me-p1', { loading: false })
  expect(service.snapshot().pages[0]).toMatchObject({ loading: false, loads: 1 })
})

test('opening my tab shows its page state in the list', () => {
  const { fake, service, seen } = rig()
  const p = service.openMine('localhost:5173')
  expect(p).toMatchObject({ id: 'me-p1', url: 'http://localhost:5173/', loading: true, canGoBack: false })
  expect(fake.calls).toEqual(['open me-p1 user http://localhost:5173/'])
  fake.events.state('me-p1', { title: 'App', loading: false })
  expect(service.snapshot().pages[0]).toMatchObject({ title: 'App', loading: false })
  expect(seen.at(-1)).toEqual(service.snapshot())
})

test('an error is cleared with null', () => {
  const { fake, service } = rig()
  service.openMine('example.com')
  fake.events.state('me-p1', { error: { code: -105, text: 'ERR_NAME_NOT_RESOLVED' } })
  expect(service.snapshot().pages[0]!.error?.code).toBe(-105)
  fake.events.state('me-p1', { error: null })
  expect(service.snapshot().pages[0]).not.toHaveProperty('error')
})

test('a late notice from a closed page neither revives the tab nor reuses its number', () => {
  const { fake, service } = rig()
  service.openMine('example.com')
  service.closePage('me-p1')
  fake.events.state('me-p1', { title: 'late' })
  fake.events.closed('me-p1')
  expect(service.snapshot().pages).toEqual([])
  expect(service.openMine('example.com').id).toBe('me-p2')
  expect(fake.calls.filter((c) => c.startsWith('close'))).toEqual(['close me-p1'])
})

test('rejects krill ports and missing pages', () => {
  const { service } = rig()
  expect(() => service.openMine('localhost:47800')).toThrow(code('blocked_url'))
  expect(() => service.navigate('me-p9', 'example.com')).toThrow(code('page_closed'))
})

test('pages of an agent space are not in my list and my commands cannot handle them', () => {
  const { fake, service, seen } = rig()
  const { id } = service.createSpace('Research')
  expect(id).toMatch(/^sp_[\w-]{12,}$/)
  const p = service.openPage(id, 'example.com')
  expect(p.url).toBe('https://example.com/')
  expect(fake.calls).toEqual([`open ${p.id} agent about:blank`])
  expect(service.snapshot().pages).toEqual([])
  expect(seen.flatMap((x) => x.pages)).toEqual([])
  for (const fn of [
    () => service.navigate(p.id, 'a.com'),
    () => service.back(p.id),
    () => service.reload(p.id),
    () => service.closePage(p.id),
  ])
    expect(fn).toThrow(code('page_closed'))
})

test('refuses over the limit instead of closing existing ones', () => {
  const { fake, service } = rig()
  const spaces = [1, 2, 3, 4, 5].map((n) => service.createSpace(`s${n}`).id)
  for (let i = 0; i < 5; i++) service.openPage(spaces[0]!, 'example.com')
  expect(() => service.openPage(spaces[0]!, 'example.com')).toThrow(code('limit_reached'))
  for (const s of spaces.slice(1, 4)) service.openPage(s, 'example.com')
  expect(() => service.openPage(spaces[4]!, 'example.com')).toThrow(code('limit_reached'))
  for (let i = 0; i < 20; i++) service.openMine('example.com')
  expect(() => service.openMine('example.com')).toThrow(code('limit_reached'))
  expect(fake.calls.some((c) => c.startsWith('close'))).toBe(false)
})

test('closing a space closes its pages and deletes the storage', async () => {
  const { fake, service } = rig()
  const { id } = service.createSpace('Research')
  service.openPage(id, 'example.com')
  service.openPage(id, 'example.org')
  await service.closeSpace(id)
  expect(fake.calls.slice(-3)).toEqual([`close ${id}-p1`, `close ${id}-p2`, `drop ${id}`])
  expect(() => service.openPage(id, 'example.com')).toThrow(code('space_closed'))
  await expect(service.closeSpace(id)).rejects.toThrow(code('space_closed'))
})

test('a new window becomes a page of the same space and follows the limit and the address rules', () => {
  const { fake, service } = rig()
  service.openMine('example.com')
  expect(fake.events.popup('me-p1', 'https://login.example/', false)).toBe('me-p2')
  expect(service.snapshot().pages[1]).toMatchObject({ openerId: 'me-p1', url: 'https://login.example/' })
  expect(fake.events.popup('me-p1', 'https://b.example/', true)).toBe('me-p3')
  expect(service.snapshot().pages[2]).toMatchObject({ background: true })
  // A window opened without an address starts as an empty page.
  expect(fake.events.popup('me-p1', '', false)).toBe('me-p4')
  expect(fake.events.popup('me-p1', 'http://127.0.0.1:47800/', false)).toBeUndefined()
  expect(fake.events.popup('me-p1', 'file:///etc/hosts', false)).toBeUndefined()
  expect(fake.events.popup('me-p99', 'https://a.example/', false)).toBeUndefined()
  for (let i = 4; i < 20; i++) fake.events.popup('me-p1', 'https://a.example/', false)
  expect(fake.events.popup('me-p1', 'https://a.example/', false)).toBeUndefined()
  // The host already made the page, so it is not opened again.
  expect(fake.calls).toEqual(['open me-p1 user https://example.com/'])
})

test('a page that closes itself leaves the list', () => {
  const { fake, service } = rig()
  service.openMine('example.com')
  fake.events.closed('me-p1')
  expect(service.snapshot().pages).toEqual([])
  expect(fake.calls).toHaveLength(1)
})

test('after a restart my tabs are restored asleep and open when viewed', () => {
  const first = rig()
  first.service.openMine('example.com')
  first.service.openMine('about:blank')
  first.service.openPage(first.service.createSpace('Research').id, 'agent.example')
  expect(first.settings.get('browser.tabs')).toEqual(['https://example.com/'])
  const { fake, service } = rig(first.settings.get('browser.tabs') as string[])
  expect(service.snapshot().pages).toEqual([
    { id: 'me-p1', url: 'https://example.com/', title: '', loading: false, canGoBack: false, sleeping: true },
  ])
  expect(fake.calls).toEqual([])
  service.reload('me-p1')
  expect(fake.calls).toEqual(['open me-p1 user https://example.com/'])
  expect(service.snapshot().pages[0]).not.toHaveProperty('sleeping')
  service.reload('me-p1')
  expect(fake.calls.at(-1)).toBe('reload me-p1')
})

test('closing a sleeping tab or changing its profile makes the host drop the history it was holding', () => {
  const { fake, service } = rig(['https://a.example/', 'https://b.example/'])
  service.navigate('me-p1', 'c.example')
  service.closePage('me-p2')
  expect(fake.calls).toEqual(['open me-p1 user https://c.example/', 'close me-p2'])
  const next = rig(['https://a.example/'])
  const to = next.service.createProfile('Work').id
  next.service.switchProfile('me-p1', to)
  expect(next.fake.calls).toEqual(['close me-p1', `open me-p1 user https://a.example/ in ${to}`])
})

test('skips odd saved values', () => {
  const { service } = rig([
    'file:///etc/hosts',
    'http://127.0.0.1:47800/',
    'https://ok.example/',
    3 as unknown as string,
  ])
  expect(service.snapshot().pages.map((p) => p.url)).toEqual(['https://ok.example/'])
})

test('closes everything at shutdown but keeps the saved tabs', async () => {
  const { fake, service, settings } = rig()
  service.openMine('example.com')
  const { id } = service.createSpace('Research')
  service.openPage(id, 'example.com')
  await service.close()
  expect(fake.calls).toEqual(expect.arrayContaining(['close me-p1', `close ${id}-p1`, `drop ${id}`]))
  fake.events.closed('me-p1')
  expect(settings.get('browser.tabs')).toEqual(['https://example.com/'])
})

test('answers that it is unavailable without a host', () => {
  const { store } = rig()
  const service = new BrowserService({ store, pitterPorts: () => [] })
  expect(service.snapshot()).toEqual({ available: false, pages: [], spaces: [] })
  expect(() => service.openMine('example.com')).toThrow(code('browser_unavailable'))
  expect(() => service.createSpace('Research')).toThrow(code('browser_unavailable'))
})

test('on a navigation, shows the new address and the loading state at once and clears the earlier error', () => {
  const { fake, service } = rig()
  service.openMine('about:blank')
  fake.events.state('me-p1', { loading: false, error: { code: -105, text: 'ERR' } })
  service.navigate('me-p1', 'slow.example')
  const page = service.snapshot().pages[0]!
  expect(page).toMatchObject({ url: 'https://slow.example/', loading: true })
  expect(page).not.toHaveProperty('error')
})

test('saves the tab address only when it changes', () => {
  const { fake, service, store } = rig()
  let saves = 0
  const set = store.setSetting
  store.setSetting = (k, v) => {
    saves++
    set(k, v)
  }
  service.openMine('example.com')
  for (let i = 0; i < 50; i++) fake.events.state('me-p1', { title: `t${i}` })
  expect(saves).toBe(1)
})

test('a document made by a site (blob) opens in a new window but is not saved', () => {
  const { fake, service, settings } = rig()
  service.openMine('example.com')
  expect(fake.events.popup('me-p1', 'blob:https://example.com/123', false)).toBe('me-p2')
  expect(fake.events.popup('me-p1', 'blob:null/123', false)).toBeUndefined()
  expect(settings.get('browser.tabs')).toEqual(['https://example.com/'])
})

test('a change to the memory saver setting applies at once, and tabs that opened each other are reported as linked', () => {
  const fake = fakeBrowser()
  const memory = { browserGuestWorktreeRetentionBudget: false, browserMemorySaverHours: 4 }
  const service = new BrowserService({
    store: { getSetting: (_k, f) => f, setSetting: () => {} },
    host: fake.host,
    pitterPorts: () => [],
    memoryPolicy: () => memory,
  })
  expect(fake.events.restHours()).toBe(0)
  memory.browserGuestWorktreeRetentionBudget = true
  expect(fake.events.restHours()).toBe(4)
  memory.browserMemorySaverHours = 8
  expect(fake.events.restHours()).toBe(8)
  const alone = service.openMine('example.com').id
  const parent = service.openMine('test.example').id
  const child = fake.events.popup(parent, 'https://test.example/auth', false)!
  expect([alone, parent, child].map((id) => fake.events.linked(id))).toEqual([false, true, true])
  service.closePage(parent)
  expect(fake.events.linked(child)).toBe(false)
})

test('profiles made automatically per place still open a tab in a new place past 50', () => {
  const { service } = rig()
  service.setPrefs({ scope: 'worktree' })
  for (let i = 0; i < 51; i++) {
    const { id } = service.openMine('example.com', { worktree: { id: `w${i}`, name: `w${i}` } })
    service.closePage(id)
  }
  expect(service.profiles).toHaveLength(51)
  // Only the ones made by a person are counted.
  for (let i = 0; i < 50; i++) service.createProfile(`p${i}`)
  expect(() => service.createProfile('One more')).toThrow(code('limit_reached'))
})

test('an icon is fetched with the profile of its tab, and one from the history without a profile', async () => {
  const { fake, service } = rig()
  const work = service.createProfile('Work').id
  service.setPrefs({ profile: work })
  const { id } = service.openMine('example.com')
  fake.events.state(id, { loading: false, icon: 'https://example.com/i.png' })
  await service.icon('https://example.com/i.png')
  expect(fake.calls.at(-1)).toBe(`icon https://example.com/i.png in ${work}`)
  service.closePage(id)
  await service.icon('https://example.com/i.png')
  expect(fake.calls.at(-1)).toBe('icon https://example.com/i.png')
})
