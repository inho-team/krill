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

test('다시 읽은 횟수를 센다. 화면이 읽는 중을 놓쳐도 새로 그려진 것을 안다', () => {
  const { service, fake } = rig()
  service.openMine('localhost:5173')
  fake.events.state('me-p1', { loading: false })
  expect(service.snapshot().pages[0]).not.toHaveProperty('loads')
  fake.events.state('me-p1', { loading: true })
  fake.events.state('me-p1', { loading: true })
  fake.events.state('me-p1', { loading: false })
  expect(service.snapshot().pages[0]).toMatchObject({ loading: false, loads: 1 })
})

test('내 탭을 열면 페이지 상태가 목록에 반영된다', () => {
  const { fake, service, seen } = rig()
  const p = service.openMine('localhost:5173')
  expect(p).toMatchObject({ id: 'me-p1', url: 'http://localhost:5173/', loading: true, canGoBack: false })
  expect(fake.calls).toEqual(['open me-p1 user http://localhost:5173/'])
  fake.events.state('me-p1', { title: '앱', loading: false })
  expect(service.snapshot().pages[0]).toMatchObject({ title: '앱', loading: false })
  expect(seen.at(-1)).toEqual(service.snapshot())
})

test('오류는 null로 지운다', () => {
  const { fake, service } = rig()
  service.openMine('example.com')
  fake.events.state('me-p1', { error: { code: -105, text: 'ERR_NAME_NOT_RESOLVED' } })
  expect(service.snapshot().pages[0]!.error?.code).toBe(-105)
  fake.events.state('me-p1', { error: null })
  expect(service.snapshot().pages[0]).not.toHaveProperty('error')
})

test('닫은 페이지의 늦은 알림은 탭을 되살리지 않고 번호도 다시 쓰지 않는다', () => {
  const { fake, service } = rig()
  service.openMine('example.com')
  service.closePage('me-p1')
  fake.events.state('me-p1', { title: '늦음' })
  fake.events.closed('me-p1')
  expect(service.snapshot().pages).toEqual([])
  expect(service.openMine('example.com').id).toBe('me-p2')
  expect(fake.calls.filter((c) => c.startsWith('close'))).toEqual(['close me-p1'])
})

test('krill 포트와 없는 페이지는 거절한다', () => {
  const { service } = rig()
  expect(() => service.openMine('localhost:47800')).toThrow(code('blocked_url'))
  expect(() => service.navigate('me-p9', 'example.com')).toThrow(code('page_closed'))
})

test('에이전트 공간의 페이지는 내 목록에 없고 내 명령으로 다룰 수 없다', () => {
  const { fake, service, seen } = rig()
  const { id } = service.createSpace('조사')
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

test('한도를 넘으면 기존 것을 닫지 않고 거절한다', () => {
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

test('공간을 닫으면 페이지를 닫고 저장소를 지운다', async () => {
  const { fake, service } = rig()
  const { id } = service.createSpace('조사')
  service.openPage(id, 'example.com')
  service.openPage(id, 'example.org')
  await service.closeSpace(id)
  expect(fake.calls.slice(-3)).toEqual([`close ${id}-p1`, `close ${id}-p2`, `drop ${id}`])
  expect(() => service.openPage(id, 'example.com')).toThrow(code('space_closed'))
  await expect(service.closeSpace(id)).rejects.toThrow(code('space_closed'))
})

test('새 창은 같은 공간의 페이지가 되고 한도와 주소 제한을 따른다', () => {
  const { fake, service } = rig()
  service.openMine('example.com')
  expect(fake.events.popup('me-p1', 'https://login.example/', false)).toBe('me-p2')
  expect(service.snapshot().pages[1]).toMatchObject({ openerId: 'me-p1', url: 'https://login.example/' })
  expect(fake.events.popup('me-p1', 'https://b.example/', true)).toBe('me-p3')
  expect(service.snapshot().pages[2]).toMatchObject({ background: true })
  // 주소 없이 연 창은 빈 페이지로 시작한다.
  expect(fake.events.popup('me-p1', '', false)).toBe('me-p4')
  expect(fake.events.popup('me-p1', 'http://127.0.0.1:47800/', false)).toBeUndefined()
  expect(fake.events.popup('me-p1', 'file:///etc/hosts', false)).toBeUndefined()
  expect(fake.events.popup('me-p99', 'https://a.example/', false)).toBeUndefined()
  for (let i = 4; i < 20; i++) fake.events.popup('me-p1', 'https://a.example/', false)
  expect(fake.events.popup('me-p1', 'https://a.example/', false)).toBeUndefined()
  // 호스트가 이미 만든 페이지라 다시 열지 않는다.
  expect(fake.calls).toEqual(['open me-p1 user https://example.com/'])
})

test('페이지가 스스로 닫히면 목록에서 빠진다', () => {
  const { fake, service } = rig()
  service.openMine('example.com')
  fake.events.closed('me-p1')
  expect(service.snapshot().pages).toEqual([])
  expect(fake.calls).toHaveLength(1)
})

test('다시 켜면 내 탭을 잠든 채로 복원하고 볼 때 연다', () => {
  const first = rig()
  first.service.openMine('example.com')
  first.service.openMine('about:blank')
  first.service.openPage(first.service.createSpace('조사').id, 'agent.example')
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

test('잠든 탭도 닫거나 프로필을 바꾸면 호스트가 들고 있던 앞뒤 기록을 버리게 한다', () => {
  const { fake, service } = rig(['https://a.example/', 'https://b.example/'])
  service.navigate('me-p1', 'c.example')
  service.closePage('me-p2')
  expect(fake.calls).toEqual(['open me-p1 user https://c.example/', 'close me-p2'])
  const next = rig(['https://a.example/'])
  const to = next.service.createProfile('일').id
  next.service.switchProfile('me-p1', to)
  expect(next.fake.calls).toEqual(['close me-p1', `open me-p1 user https://a.example/ in ${to}`])
})

test('저장된 값이 이상하면 건너뛴다', () => {
  const { service } = rig([
    'file:///etc/hosts',
    'http://127.0.0.1:47800/',
    'https://ok.example/',
    3 as unknown as string,
  ])
  expect(service.snapshot().pages.map((p) => p.url)).toEqual(['https://ok.example/'])
})

test('끌 때 모두 닫지만 저장한 탭은 남긴다', async () => {
  const { fake, service, settings } = rig()
  service.openMine('example.com')
  const { id } = service.createSpace('조사')
  service.openPage(id, 'example.com')
  await service.close()
  expect(fake.calls).toEqual(expect.arrayContaining(['close me-p1', `close ${id}-p1`, `drop ${id}`]))
  fake.events.closed('me-p1')
  expect(settings.get('browser.tabs')).toEqual(['https://example.com/'])
})

test('호스트가 없으면 쓸 수 없다고 답한다', () => {
  const { store } = rig()
  const service = new BrowserService({ store, pitterPorts: () => [] })
  expect(service.snapshot()).toEqual({ available: false, pages: [], spaces: [] })
  expect(() => service.openMine('example.com')).toThrow(code('browser_unavailable'))
  expect(() => service.createSpace('조사')).toThrow(code('browser_unavailable'))
})

test('이동을 받으면 바로 새 주소와 읽는 중을 보이고 앞의 오류를 지운다', () => {
  const { fake, service } = rig()
  service.openMine('about:blank')
  fake.events.state('me-p1', { loading: false, error: { code: -105, text: 'ERR' } })
  service.navigate('me-p1', 'slow.example')
  const page = service.snapshot().pages[0]!
  expect(page).toMatchObject({ url: 'https://slow.example/', loading: true })
  expect(page).not.toHaveProperty('error')
})

test('탭 주소는 바뀔 때만 저장한다', () => {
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

test('사이트가 만든 문서(blob)는 새 창으로 열되 저장하지 않는다', () => {
  const { fake, service, settings } = rig()
  service.openMine('example.com')
  expect(fake.events.popup('me-p1', 'blob:https://example.com/123', false)).toBe('me-p2')
  expect(fake.events.popup('me-p1', 'blob:null/123', false)).toBeUndefined()
  expect(settings.get('browser.tabs')).toEqual(['https://example.com/'])
})

test('메모리 절약 설정을 바꾸면 바로 반영하고, 서로 연 탭은 이어진 것으로 알린다', () => {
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

test('자리마다 저절로 생기는 프로필은 50개를 넘어도 새 자리에서 탭을 연다', () => {
  const { service } = rig()
  service.setPrefs({ scope: 'worktree' })
  for (let i = 0; i < 51; i++) {
    const { id } = service.openMine('example.com', { worktree: { id: `w${i}`, name: `w${i}` } })
    service.closePage(id)
  }
  expect(service.profiles).toHaveLength(51)
  // 사람이 만드는 것만 센다.
  for (let i = 0; i < 50; i++) service.createProfile(`p${i}`)
  expect(() => service.createProfile('하나 더')).toThrow(code('limit_reached'))
})

test('아이콘은 그 탭의 프로필로 받고, 방문 기록의 것은 프로필 없이 받는다', async () => {
  const { fake, service } = rig()
  const work = service.createProfile('일').id
  service.setPrefs({ profile: work })
  const { id } = service.openMine('example.com')
  fake.events.state(id, { loading: false, icon: 'https://example.com/i.png' })
  await service.icon('https://example.com/i.png')
  expect(fake.calls.at(-1)).toBe(`icon https://example.com/i.png in ${work}`)
  service.closePage(id)
  await service.icon('https://example.com/i.png')
  expect(fake.calls.at(-1)).toBe('icon https://example.com/i.png')
})
