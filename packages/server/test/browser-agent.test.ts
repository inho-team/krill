import { ActionError, type ActionResult, type Cdp } from '@pitter/browser'
import type { BrowserPageAction, BrowserSnapshot } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { BrowserAgents, type Driver } from '../src/browser/browser-agent.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

const cdp: Cdp = { send: async () => ({}), on: () => () => {} }

function rig(settings = new Map<string, unknown>()) {
  const fake = fakeBrowser()
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
  }
  let now = 1_000_000
  const acts: string[] = []
  /** What the next action does. Without one it succeeds at once. */
  const next: ((a: BrowserPageAction, signal: AbortSignal) => Promise<ActionResult>)[] = []
  const driver: Driver = {
    run: async (a, signal) => {
      acts.push(a.do)
      return (await next.shift()?.(a, signal)) ?? { receipt: {} }
    },
    control: async () => {},
    measure: () => Promise.reject(new Error('not measured')),
    pickOne: async () => undefined,
    stepOne: async () => undefined,
    mark: async () => {},
    pickAt: async () => undefined,
    stepAt: async () => undefined,
    input: () => {},
    dispose: () => void acts.push('dispose'),
  }
  fake.host.cdp = async () => cdp
  const service = new BrowserService({ store, host: fake.host, pitterPorts: () => [47800] })
  const agents = new BrowserAgents({ browser: service, store, attach: async () => driver, now: () => now })
  return { fake, service, agents, driver, settings, acts, next, pass: (ms: number) => (now += ms) }
}
const code = (c: string) => expect.objectContaining({ code: c })
const MIN = 60_000

test('shows only the spaces of the same session or the same ticket', () => {
  const { agents } = rig()
  const a = agents.create({ name: 'Plans', ticket: 'PIT-1', me: 's1' })
  const b = agents.create({ name: 'Docs', me: 's2' })
  expect(agents.list({ me: 's1' }).map((s) => s.id)).toEqual([a.id])
  expect(agents.list({ ticket: 'PIT-1' }).map((s) => s.id)).toEqual([a.id])
  expect(agents.list({ ticket: 'KRL-1' }).map((s) => s.id)).toEqual([a.id])
  expect(agents.list({ ticket: 'x' })).toEqual([])
  expect(agents.list({ me: 's2' }).map((s) => s.id)).toEqual([b.id])
  // If the caller is unknown, spaces of other agents are not shown.
  expect(agents.list({})).toEqual([])
})

test('opens a page, acts and closes it; names start from p1 within a space', async () => {
  const { agents, acts, next, fake } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  const opened = await agents.act(run.id, { open: 'localhost:5173' })
  expect(opened).toMatchObject({ page: 'p1', space: { pages: [{ page: 'p1' }], running: true } })
  // Opens an empty page first and then navigates through CDP.
  expect(fake.calls[0]).toBe(`open ${id}-p1 agent about:blank`)
  next.push(async () => ({ receipt: { value: 'text' } }))
  expect((await agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).receipt.value).toBe('text')
  await agents.act(run.id, { close: 'p1' })
  expect(acts).toEqual(['goto', 'snapshot', 'dispose'])
  await expect(agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).rejects.toThrow(code('page_closed'))
  expect((await agents.act(run.id, { open: 'example.com' })).page).toBe('p2')
})

test('does not keep a page that failed to open', async () => {
  const { agents, next } = rig()
  const run = agents.start(agents.create({ name: 'a' }).id)
  next.push(async () => Promise.reject(new ActionError('navigation_failed', 'could not open')))
  await expect(agents.act(run.id, { open: 'example.com' })).rejects.toThrow(code('navigation_failed'))
  await expect(agents.act(run.id, { open: 'localhost:47800' })).rejects.toThrow(code('blocked_url'))
  expect(agents.space(run.spaceId).pages).toEqual([])
})

test('navigation addresses also block Pitter ports and files', async () => {
  const { agents, acts } = rig()
  const run = agents.start(agents.create({ name: 'a' }).id)
  await agents.act(run.id, { open: 'example.com' })
  const go = (url: string) => agents.act(run.id, { page: 'p1', action: { do: 'goto', url } })
  await expect(go('http://127.0.0.1:47800/')).rejects.toThrow(code('blocked_url'))
  await expect(go('file:///etc/hosts')).rejects.toThrow(code('bad_url'))
  expect(acts).toEqual(['goto'])
})

test('a space runs one thing at a time, and ending it stops the remaining actions', async () => {
  const { agents, next } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  expect(() => agents.start(id)).toThrow(code('busy'))
  await agents.act(run.id, { open: 'example.com' })
  next.push(
    (_a, signal) =>
      new Promise((_r, reject) =>
        signal.addEventListener('abort', () => reject(new ActionError('run_ended', 'ended'))),
      ),
  )
  const pending = agents.act(run.id, { page: 'p1', action: { do: 'click', target: '@1' } })
  await new Promise((r) => setTimeout(r, 5))
  run.end()
  await expect(pending).rejects.toThrow(code('run_ended'))
  await expect(agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).rejects.toThrow(code('run_ended'))
  agents.start(id).end()
})

test('a new window is named in the result of the action', async () => {
  const { agents, next, fake } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'example.com' })
  next.push(async () => {
    expect(fake.events.popup(`${id}-p1`, 'https://example.com/pay', false)).toBe(`${id}-p2`)
    return { receipt: {} }
  })
  const r = await agents.act(run.id, { page: 'p1', action: { do: 'click', target: '@1' } })
  expect(r.receipt.popups).toEqual(['p2'])
  expect(r.space.pages[1]).toMatchObject({ page: 'p2', opener: 'p1' })
  expect((await agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).receipt.popups).toBeUndefined()
})

test('unloads pages after 30 idle minutes and says so when the next action reopens them', async () => {
  const { agents, acts, fake, pass, next } = rig()
  const { id } = agents.create({ name: 'a' })
  let run = agents.start(id)
  await agents.act(run.id, { open: 'example.com/a' })
  fake.events.state(`${id}-p1`, { url: 'https://example.com/b', title: 'B' })
  run.end()
  pass(29 * MIN)
  agents.sweep()
  expect(agents.space(id).pages[0]!.sleeping).toBeUndefined()
  pass(2 * MIN)
  agents.sweep()
  expect(agents.space(id).pages).toEqual([{ page: 'p1', url: 'https://example.com/b', title: 'B', sleeping: true }])
  expect(fake.calls.at(-1)).toBe(`close ${id}-p1`)
  run = agents.start(id)
  await Promise.resolve()
  acts.length = 0
  next.push(async (a) => {
    expect(a).toEqual({ do: 'goto', url: 'https://example.com/b' })
    return { receipt: {} }
  })
  const r = await agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })
  expect(acts).toEqual(['goto', 'snapshot'])
  expect(r.receipt.notes).toEqual([expect.stringContaining('has been opened again')])
})

test('does not unload during an action, however long it takes', async () => {
  const { agents, next, pass } = rig()
  const run = agents.start(agents.create({ name: 'a' }).id)
  await agents.act(run.id, { open: 'example.com' })
  let done!: (r: ActionResult) => void
  next.push(() => new Promise((r) => (done = r)))
  const pending = agents.act(run.id, { page: 'p1', action: { do: 'waitForText', text: 'x' } })
  await new Promise((r) => setTimeout(r, 5))
  pass(31 * MIN)
  agents.sweep()
  expect(agents.space(run.spaceId).pages[0]!.sleeping).toBeUndefined()
  done({ receipt: {} })
  await pending
})

test('an unloaded space does not count toward the limit', async () => {
  const { agents, pass } = rig()
  const open = async () => {
    const run = agents.start(agents.create({ name: 'a' }).id)
    await agents.act(run.id, { open: 'example.com' }).finally(() => run.end())
  }
  for (let i = 0; i < 4; i++) await open()
  await expect(open()).rejects.toThrow(code('limit_reached'))
  pass(31 * MIN)
  agents.sweep()
  await open()
})

test('after krill quits, a space shows as "interrupted" next time and does not act', async () => {
  const first = rig()
  const { id } = first.agents.create({ name: 'Research', me: 's1' })
  await first.agents.close()
  await first.service.close()
  const again = rig(first.settings)
  expect(again.agents.list({ me: 's1' })).toEqual([
    { id, name: 'Research', state: 'interrupted', running: false, pages: [] },
  ])
  expect(() => again.agents.start(id)).toThrow(code('space_closed'))
  await again.agents.finish(id)
  expect(again.agents.list({ me: 's1' })).toEqual([])
  // One already interrupted does not show up again next time.
  expect(rig(first.settings).agents.list({ me: 's1' })).toEqual([])
})

test('finishing stops the run and deletes the pages and the storage', async () => {
  const { agents, fake, acts } = rig()
  const { id } = agents.create({ name: 'a', me: 's1' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'example.com' })
  await agents.finish(id)
  expect(acts.at(-1)).toBe('dispose')
  expect(fake.calls.slice(-2)).toEqual([`close ${id}-p1`, `drop ${id}`])
  expect(agents.list({ me: 's1' })).toEqual([])
  await expect(agents.act(run.id, { open: 'example.com' })).rejects.toThrow(code('run_ended'))
  await expect(agents.finish(id)).rejects.toThrow(code('space_closed'))
})

test('the record keeps only time, action, site and result, for the last 500', async () => {
  const { agents, next, service } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'https://example.com/secret?token=abc' })
  next.push(async () => Promise.reject(new ActionError('not_found', 'missing')))
  await agents.act(run.id, { page: 'p1', action: { do: 'fill', target: '@1', text: 'hunter2' } }).catch(() => {})
  expect(agents.history(id)).toEqual([
    { at: 1_000_000, do: 'goto', pageId: `${id}-p1`, site: 'example.com' },
    { at: 1_000_000, do: 'fill', pageId: `${id}-p1`, site: 'example.com', error: 'not_found' },
  ])
  for (let i = 0; i < 600; i++) await agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })
  expect(agents.history(id)).toHaveLength(500)
  const snap: BrowserSnapshot = service.snapshot()
  expect(snap.spaces).toMatchObject([{ id, name: 'a', state: 'agent', running: true, last: { do: 'snapshot' } }])
  expect(JSON.stringify(agents.history(id))).not.toMatch(/hunter2|secret|token/)
})

test('when a page closes itself or hangs, the action gives page_closed', async () => {
  const { agents, fake, acts } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'example.com' })
  fake.events.closed(`${id}-p1`)
  await expect.poll(() => acts.at(-1)).toBe('dispose')
  await expect(agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).rejects.toThrow(code('page_closed'))
})

test('tells the agent when a page waits for a passkey, and dismissing the window cancels the request', async () => {
  const { agents, acts, fake } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'example.com' })
  fake.events.state(`${id}-p1`, { passkey: { id: 'k1', from: 'https://example.com' } })
  const r = await agents.act(run.id, { page: 'p1', action: { do: 'click', target: '@1' } })
  expect(r.receipt.notes?.join()).toContain('https://example.com is waiting for a passkey or security key')
  await agents.act(run.id, { page: 'p1', action: { do: 'dialog', accept: false } })
  expect(fake.calls.at(-1)).toContain('passkey')
  // With nothing waiting, it answers the alert dialog as before.
  expect(acts).toEqual(['goto', 'click'])
  fake.events.state(`${id}-p1`, { passkey: null })
  await agents.act(run.id, { page: 'p1', action: { do: 'dialog', accept: false } })
  expect(acts.at(-1)).toBe('dialog')
})

test('measures only a running space, and stops when the user takes it', async () => {
  const { agents, driver } = rig()
  const s = agents.create({ name: 'Check' })
  const run = agents.start(s.id)
  await agents.act(run.id, { open: 'https://a.example/' })
  const size = { width: 390, height: 844 }
  driver.measure = (_size, _focus, signal) =>
    new Promise((_r, bad) => signal.addEventListener('abort', () => bad(signal.reason as Error)))
  const work = agents.measure(run.id, 'p1', size, true)
  await Promise.all([
    expect(work).rejects.toEqual(code('user_in_control')),
    new Promise((r) => setTimeout(r)).then(() => agents.take(s.id)),
  ])
  // Even after it is given back, the interrupted run cannot measure.
  await agents.giveBack(s.id)
  await expect(agents.measure(run.id, 'p1', size, true)).rejects.toEqual(code('user_in_control'))
  run.end()
  await expect(agents.measure(run.id, 'p1', size, true)).rejects.toEqual(code('run_ended'))
})
