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

test('only the phone that borrowed a tab sees and moves it, and giving it back lifts what was blocked and returns it to the window', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  expect(() => t.view(id, 'a')).toThrow(expect.objectContaining({ code: 'page_closed' }))
  await t.lent.take(id, 'a')
  expect(t.page(id)?.remote).toBe(true)
  // Neither another phone nor the screen of this computer can see it.
  expect(() => t.view(id, 'b')).toThrow(expect.objectContaining({ code: 'page_closed' }))
  expect(() => t.view(id)).toThrow(expect.objectContaining({ code: 'page_closed' }))
  const v = t.view(id, 'a')
  v.input({ type: 'size', width: 390, height: 700 })
  await expect.poll(() => t.seen).toContain('Page.startScreencast')
  t.frame()
  expect(v.frames).toBe(1)
  v.input({ type: 'text', text: 'text' })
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

test('the earlier phone is disconnected when another phone takes the tab', async () => {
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

test('when two phones take it at once only one gets it, and the earlier connections are all cleaned up', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  await t.lent.take(id, 'a')
  await Promise.all([t.lent.take(id, 'b'), t.lent.take(id, 'c')])
  expect(t.lent.holder(id)).toBe('c')
  await t.lent.giveBack(id)
  // It must detach as many times as it attached.
  expect(t.seen.filter((c) => c === 'dispose')).toHaveLength(t.opts.length)
  expect(did(t, /^inspect done/)).toHaveLength(t.opts.length)
  expect(t.page(id)?.remote).toBeUndefined()
})

test('does not lend a tab that closes while waiting to get it back', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  await t.lent.take(id, 'a')
  const taking = t.lent.take(id, 'b')
  t.browser.closePage(id)
  await expect(taking).rejects.toMatchObject({ code: 'page_closed' })
  expect(t.lent.holder(id)).toBeUndefined()
})

test('gets the tab back after a long time with no screen watching', async () => {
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

test('lends new windows a lent tab opened earlier along with it, and leaves later ones and those of others alone', async () => {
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

test('an idle tab is opened and then lent, and attaches again when the page is recreated', async () => {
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
  const { id: profile } = t.browser.createProfile('Work')
  t.browser.switchProfile(id, profile)
  await expect.poll(() => t.seen).toContain('Page.startScreencast')
  expect(v.gone).toBe(0)
  expect(t.page(id)?.remote).toBe(true)
  expect(did(t, /^(lend|resize)/)).toEqual([`lend ${id}`, `resize ${id} 390x700`])
})

test('a tab that could not be attached counts as not lent', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  t.fake.host.inspect = async () => {
    throw new Error('cannot attach')
  }
  await t.lent.take(id, 'a')
  await expect.poll(() => t.page(id)?.remote).toBeUndefined()
  expect(t.lent.holder(id)).toBeUndefined()
})

test('closing the tab also disconnects the phone watching it', async () => {
  const t = rig()
  const { id } = t.browser.openMine('example.com')
  await t.lent.take(id, 'a')
  const v = t.view(id, 'a')
  t.browser.closePage(id)
  expect(v.gone).toBe(1)
  expect(t.lent.holder(id)).toBeUndefined()
})
