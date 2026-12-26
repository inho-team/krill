import type { AttachOptions, Cdp } from '@pitter/browser'
import { afterEach, expect, test, vi } from 'vitest'
import { BrowserAgents } from '../src/browser/browser-agent.js'
import { LentTabs } from '../src/browser/browser-lent.js'
import { BrowserScreens } from '../src/browser/browser-screen.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
afterEach(() => vi.useRealTimers())

function rig(idleMs?: number) {
  const fake = fakeBrowser()
  const settings = new Map<string, unknown>()
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
  }
  const browser = new BrowserService({ store, host: fake.host, pitterPorts: () => [] })
  const agents = new BrowserAgents({ browser, store })
  const seen: string[] = []
  const listeners = new Set<Parameters<Cdp['on']>[0]>()
  fake.inspected = {
    send: async (m) => (void seen.push(m), {}),
    on: (l) => (listeners.add(l), () => listeners.delete(l)),
  }
  const opts: AttachOptions[] = []
  const lent = new LentTabs(browser, {
    ...(idleMs === undefined ? {} : { idleMs }),
    attach: async (_c, o) => {
      opts.push(o)
      return {
        control: async (who) => void seen.push(`control ${who}`),
        input: (m) => void seen.push(`input ${m.type}`),
        pickAt: async () => undefined,
        stepAt: async () => undefined,
        dispose: () => void seen.push('dispose'),
      }
    },
  })
  const screens = new BrowserScreens(browser, agents, lent)
  const view = (pageId: string, device?: string) => {
    const v = { frames: 0, gone: 0 }
    const s = screens.attach(
      pageId,
      { frame: () => v.frames++, message: () => {}, bufferedAmount: () => 0, gone: () => v.gone++ },
      device,
    )
    return Object.assign(v, s)
  }
  const frame = () =>
    listeners.forEach((l) =>
      l('Page.screencastFrame', { data: 'aW1n', sessionId: 1, metadata: { deviceWidth: 390, deviceHeight: 700 } }),
    )
  const page = (id: string) => browser.myPage(id)
  return { fake, browser, lent, seen, opts, view, frame, page }
}
const did = (t: ReturnType<typeof rig>, what: RegExp) => t.fake.calls.filter((c) => what.test(c))

test('빌린 폰만 그 탭을 보고 움직이고, 돌려주면 막아 둔 것을 풀고 창으로 돌아온다', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  expect(() => t.view(id, 'a')).toThrow(expect.objectContaining({ code: 'page_closed' }))
  await t.lent.take(id, 'a')
  expect(t.page(id)?.remote).toBe(true)
  // 다른 폰도, 이 컴퓨터의 화면도 볼 수 없다.
  expect(() => t.view(id, 'b')).toThrow(expect.objectContaining({ code: 'page_closed' }))
  expect(() => t.view(id)).toThrow(expect.objectContaining({ code: 'page_closed' }))
  const v = t.view(id, 'a')
  v.input({ type: 'size', width: 390, height: 700 })
  await expect.poll(() => t.seen).toContain('Page.startScreencast')
  t.frame()
  expect(v.frames).toBe(1)
  v.input({ type: 'text', text: '글' })
  await tick()
  expect(t.seen).toContain('input text')
  expect(did(t, /^(lend|resize)/)).toEqual([`lend ${id}`, `resize ${id} 390x700`])
  t.seen.length = 0
  await t.lent.giveBack(id)
  expect(v.gone).toBe(1)
  expect(t.seen.filter((c) => c === 'control user' || c === 'dispose')).toEqual(['control user', 'dispose'])
  expect(did(t, /^(inspect done|reclaim)/)).toEqual([`inspect done ${id}`, `reclaim ${id}`])
  expect(t.page(id)?.remote).toBeUndefined()
})

test('다른 폰이 가져가면 앞의 폰은 끊긴다', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  await t.lent.take(id, 'a')
  const v = t.view(id, 'a')
  await t.lent.take(id, 'b')
  expect(v.gone).toBe(1)
  expect(t.lent.of('a')).toEqual([])
  expect(t.lent.holder(id)).toBe('b')
  await t.lent.giveBackAll('a')
  expect(t.lent.holder(id)).toBe('b')
  await t.lent.giveBackAll('b')
  expect(t.lent.holder(id)).toBeUndefined()
})

test('두 폰이 동시에 가져가면 한 폰만 쓰고, 앞의 연결은 모두 정리한다', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  await t.lent.take(id, 'a')
  await Promise.all([t.lent.take(id, 'b'), t.lent.take(id, 'c')])
  expect(t.lent.holder(id)).toBe('c')
  await t.lent.giveBack(id)
  // 붙은 만큼 떼어야 한다.
  expect(t.seen.filter((c) => c === 'dispose')).toHaveLength(t.opts.length)
  expect(did(t, /^inspect done/)).toHaveLength(t.opts.length)
  expect(t.page(id)?.remote).toBeUndefined()
})

test('돌려받기를 기다리는 사이 탭이 닫히면 빌려주지 않는다', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  await t.lent.take(id, 'a')
  const taking = t.lent.take(id, 'b')
  t.browser.closePage(id)
  await expect(taking).rejects.toMatchObject({ code: 'page_closed' })
  expect(t.lent.holder(id)).toBeUndefined()
})

test('보는 화면이 없는 채로 오래 지나면 돌려받는다', async () => {
  const t = rig(1000)
  const { id } = t.browser.openMine('example.com')
  vi.useFakeTimers()
  await t.lent.take(id, 'a')
  await vi.advanceTimersByTimeAsync(900)
  const v = t.view(id, 'a')
  await vi.advanceTimersByTimeAsync(5000)
  expect(t.lent.holder(id)).toBe('a')
  v.close()
  await vi.advanceTimersByTimeAsync(900)
  expect(t.lent.holder(id)).toBe('a')
  await vi.advanceTimersByTimeAsync(200)
  expect(t.lent.holder(id)).toBeUndefined()
})

test('빌려준 탭이 앞에 연 새 창은 함께 빌려주고, 뒤에 연 것과 남의 새 창은 그대로 둔다', async () => {
  const t = rig()
  const a = t.browser.openMine('example.com')
  const b = t.browser.openMine('example.org')
  await t.lent.take(a.id, 'a')
  const popup = (from: string, background: boolean) => {
    const id = t.fake.events.popup(from, 'https://login.example/', background)!
    t.fake.events.opened(id)
    return id
  }
  const login = popup(a.id, false)
  popup(a.id, true)
  popup(b.id, false)
  expect(t.lent.of('a')).toEqual([a.id, login])
  t.fake.events.closed(login)
  expect(t.lent.of('a')).toEqual([a.id])
})

test('쉬던 탭은 열어서 빌려주고, 페이지를 새로 띄우면 다시 붙는다', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  t.fake.events.napped(id)
  t.fake.calls.length = 0
  await t.lent.take(id, 'a')
  expect(did(t, /^(open|lend|inspect)/).map((c) => c.split(' ')[0])).toEqual(['open', 'lend', 'inspect'])
  const v = t.view(id, 'a')
  v.input({ type: 'size', width: 390, height: 700 })
  await expect.poll(() => t.seen).toContain('Page.startScreencast')
  t.seen.length = t.fake.calls.length = 0
  const { id: profile } = t.browser.createProfile('일')
  t.browser.switchProfile(id, profile)
  await expect.poll(() => t.seen).toContain('Page.startScreencast')
  expect(v.gone).toBe(0)
  expect(t.page(id)?.remote).toBe(true)
  expect(did(t, /^(lend|resize)/)).toEqual([`lend ${id}`, `resize ${id} 390x700`])
})

test('붙지 못한 탭은 빌려주지 않은 것으로 한다', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  t.fake.host.inspect = async () => {
    throw new Error('붙을 수 없다')
  }
  await t.lent.take(id, 'a')
  await expect.poll(() => t.page(id)?.remote).toBeUndefined()
  expect(t.lent.holder(id)).toBeUndefined()
})

test('탭을 닫으면 보던 폰도 끊긴다', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  await t.lent.take(id, 'a')
  const v = t.view(id, 'a')
  t.browser.closePage(id)
  expect(v.gone).toBe(1)
  expect(t.lent.holder(id)).toBeUndefined()
})
