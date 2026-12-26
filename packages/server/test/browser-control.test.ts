import { ActionError, type ActionResult, type Cdp } from '@pitter/browser'
import type { BrowserPageAction } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { BrowserAgents, type Driver, type Resumed } from '../src/browser/browser-agent.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

const cdp: Cdp = { send: async () => ({}), on: () => () => {} }
const MIN = 60_000
const code = (c: string) => expect.objectContaining({ code: c })
const snapshot = { page: 'p1', action: { do: 'snapshot' } } as const
const live = () => new AbortController().signal

async function rig() {
  const fake = fakeBrowser()
  const settings = new Map<string, unknown>()
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
  }
  let now = 1_000_000
  const told: Resumed[] = []
  const next: ((a: BrowserPageAction, signal: AbortSignal) => Promise<ActionResult>)[] = []
  const driver: Driver = {
    run: async (a, signal) => (await next.shift()?.(a, signal)) ?? { receipt: {} },
    control: async (who) => void fake.calls.push(`driver ${who}`),
    input: (m) => void fake.calls.push(`input ${m.type}`),
    measure: () => Promise.reject(new Error('not measured')),
    pickOne: async () => undefined,
    stepOne: async () => undefined,
    mark: async () => {},
    pickAt: async () => undefined,
    stepAt: async () => undefined,
    dispose: () => {},
  }
  fake.host.cdp = async () => cdp
  const browser = new BrowserService({ store, host: fake.host, pitterPorts: () => [47800] })
  const agents = new BrowserAgents({
    browser,
    store,
    attach: async () => driver,
    now: () => now,
    resumed: (r) => void told.push(r),
  })
  const { id } = agents.create({ name: 'Research', me: 's1' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'https://app.example.com/login' })
  fake.events.state(`${id}-p1`, { url: 'https://app.example.com/login', title: 'Log in', loading: false })
  fake.calls.length = 0
  const view = () => browser.snapshot().spaces.find((s) => s.id === id)!
  /** An action that does not end until the signal arrives. */
  const hang = () =>
    next.push((_a, signal) => new Promise((_r, no) => signal.addEventListener('abort', () => no(signal.reason))))
  return { fake, browser, agents, told, id, run, view, hang, pass: (ms: number) => (now += ms) }
}

test('taking over stops the current and remaining actions, and giving back does not revive that run', async () => {
  const { agents, id, run, view, hang, fake } = await rig()
  hang()
  const going = agents.act(run.id, { page: 'p1', action: { do: 'click', target: '@1' } })
  await new Promise((r) => setTimeout(r, 5))
  const took = agents.take(id)
  // It is blocked the moment it is pressed, without waiting for the page to move.
  expect(view().state).toBe('user')
  await expect(going).rejects.toThrow(code('user_in_control'))
  await expect(agents.act(run.id, snapshot)).rejects.toThrow(code('user_in_control'))
  await took
  expect(fake.calls).toEqual([`control ${id} user`, 'driver user'])
  expect(() => agents.start(id)).toThrow(code('user_in_control'))
  await agents.giveBack(id)
  expect(fake.calls.slice(2)).toEqual([`control ${id} agent`, 'driver agent'])
  expect(view().state).toBe('agent')
  await expect(agents.act(run.id, snapshot)).rejects.toThrow(code('user_in_control'))
  run.end()
  const again = agents.start(id)
  await agents.act(again.id, snapshot)
})

test('takes over from a remote screen, moves between the Mac and the remote, and gives back', async () => {
  const { agents, id, run, view, fake } = await rig()
  const touch = () => agents.input(`${id}-p1`, { type: 'text', text: 'a' })
  const size = () => agents.resize(id, { width: 390, height: 700 })
  touch()
  size()
  await agents.take(id, true)
  expect(view()).toMatchObject({ state: 'user', remote: true })
  expect(fake.calls).toEqual([`control ${id} remote`, 'driver remote'])
  touch()
  size()
  await expect.poll(() => fake.calls.slice(2)).toEqual([`resize ${id} 390x700`, 'input text'])
  fake.calls.length = 0
  await agents.take(id)
  expect(view().remote).toBeUndefined()
  touch()
  size()
  await new Promise((r) => setTimeout(r, 5))
  expect(fake.calls).toEqual([`control ${id} user`, 'driver user'])
  await agents.take(id, true)
  await agents.giveBack(id)
  expect(view().state).toBe('agent')
  expect(view().remote).toBeUndefined()
  expect(fake.calls.slice(-2)).toEqual([`control ${id} agent`, 'driver agent'])
  await expect(agents.act(run.id, snapshot)).rejects.toThrow(code('user_in_control'))
})

test('if another screen takes over while giving back, that screen is in control', async () => {
  const { agents, id, view } = await rig()
  await agents.take(id, true)
  const back = agents.giveBack(id)
  const take = agents.take(id)
  await Promise.all([back, take])
  expect(view()).toMatchObject({ state: 'user' })
  expect(view().remote).toBeUndefined()
})

test('if another screen takes over while a login is being saved, it is not handed to the agent', async () => {
  const { agents, id, view, fake } = await rig()
  await agents.take(id, true)
  let saved = () => {}
  fake.host.copyLogin = () => new Promise((r) => (saved = () => r(1)))
  const back = agents.giveBack(id, 'example.com')
  await agents.take(id)
  saved()
  await back
  expect(view()).toMatchObject({ state: 'user' })
  expect(fake.calls.at(-1)).toBe('driver user')
})

test('while the user is in control, the agent does not get the address or title either', async () => {
  const { agents, id } = await rig()
  expect(agents.space(id).pages[0]).toMatchObject({ title: 'Log in' })
  await agents.take(id)
  expect(agents.space(id)).toMatchObject({ state: 'user', pages: [{ page: 'p1', url: '', title: '' }] })
  await agents.giveBack(id)
  expect(agents.space(id).pages[0]).toMatchObject({ title: 'Log in' })
})

test('a handoff stops the run, and taking over and giving back ends the waiting command', async () => {
  const { agents, id, run, view } = await rig()
  agents.handoff(id, 'A login is needed')
  expect(view()).toMatchObject({ state: 'waiting', ask: { kind: 'handoff', reason: 'A login is needed' } })
  await expect(agents.act(run.id, snapshot)).rejects.toThrow(code('waiting_approval'))
  expect(() => agents.handoff(id, 'again')).toThrow(code('waiting_approval'))
  expect((await agents.wait(id, 10, live())).space.state).toBe('waiting')
  const waiting = agents.wait(id, 5000, live())
  await agents.take(id)
  expect(view().ask).toBeUndefined()
  await agents.giveBack(id)
  expect(await waiting).toMatchObject({ space: { state: 'agent' }, answer: { kind: 'handoff' } })
})

test('a login copies only that site, and only after approval', async () => {
  const { agents, id, view, fake } = await rig()
  agents.login(id, 'https://app.example.com/x')
  const { ask } = view()
  expect(ask).toMatchObject({ kind: 'login', site: 'example.com' })
  expect(fake.calls).toEqual([])
  const waiting = agents.wait(id, 5000, live())
  await agents.answer(id, ask!.id, true)
  expect(fake.calls).toEqual([`copy me ${id} example.com`])
  expect(await waiting).toMatchObject({ answer: { kind: 'login', site: 'example.com', empty: false } })
  // It asks again next time.
  agents.login(id, 'example.com')
  expect(view().state).toBe('waiting')
})

test('does not answer if the request that was seen has changed', async () => {
  const { agents, id, view, fake } = await rig()
  agents.login(id, 'example.com')
  const seen = view().ask!.id
  await agents.answer(id, seen, false)
  await agents.wait(id, 10, live()).catch(() => {})
  agents.login(id, 'bank.example')
  await expect(agents.answer(id, seen, true)).rejects.toThrow(code('request_gone'))
  expect(view().state).toBe('waiting')
  expect(fake.calls).toEqual([])
})

test('a refusal is told once to the next command and the space stays', async () => {
  const { agents, id, run, view, fake } = await rig()
  run.end()
  const deny = async () => {
    agents.login(id, 'example.com')
    await agents.answer(id, view().ask!.id, false)
    expect(view().state).toBe('agent')
  }
  await deny()
  await expect(agents.wait(id, 10, live())).rejects.toThrow(code('denied'))
  agents.start(id).end()
  await deny()
  expect(() => agents.start(id)).toThrow(code('denied'))
  agents.start(id).end()
  expect(fake.calls).toEqual([])
})

test('the approval card stays if copying fails, and it says so when there is no saved login', async () => {
  const { agents, id, view, fake } = await rig()
  agents.login(id, 'example.com')
  const { copyLogin } = fake.host
  fake.host.copyLogin = async () => Promise.reject(new Error('failed'))
  await expect(agents.answer(id, view().ask!.id, true)).rejects.toThrow('failed')
  expect(view().state).toBe('waiting')
  fake.host.copyLogin = copyLogin
  fake.copied = 0
  await agents.answer(id, view().ask!.id, true)
  expect((await agents.wait(id, 10, live())).answer).toMatchObject({ empty: true })
})

test('saves only the sites chosen when giving back, and only those of open pages', async () => {
  const { agents, id, view, fake } = await rig()
  expect(view().pages[0]!.site).toBeUndefined()
  await agents.take(id)
  expect(view().pages[0]!.site).toBe('example.com')
  fake.calls.length = 0
  await expect(agents.giveBack(id, 'bank.example')).rejects.toThrow(code('bad_request'))
  expect(view().state).toBe('user')
  await agents.giveBack(id, 'example.com')
  expect(fake.calls[0]).toBe(`copy ${id} me example.com`)
})

test('a space the user controls, or that is waiting, does not go idle', async () => {
  const { agents, id, run, view, pass } = await rig()
  run.end()
  agents.handoff(id, 'check')
  pass(31 * MIN)
  agents.sweep()
  expect(view().pages[0]!.sleeping).toBeUndefined()
  await agents.take(id)
  pass(31 * MIN)
  agents.sweep()
  expect(view().pages[0]!.sleeping).toBeUndefined()
  // Counted again from the moment it is given back.
  await agents.giveBack(id)
  agents.sweep()
  expect(view().pages[0]!.sleeping).toBeUndefined()
  pass(31 * MIN)
  agents.sweep()
  expect(view().pages[0]!.sleeping).toBe(true)
  // Taking over an idle space opens its pages again.
  await agents.take(id)
  expect(view().pages[0]!.sleeping).toBeUndefined()
})

test('only pages of a space that was taken over can be moved from the screen', async () => {
  const { agents, browser, id, fake } = await rig()
  const page = `${id}-p1`
  expect(() => browser.reload(page)).toThrow(code('page_closed'))
  await agents.take(id)
  fake.calls.length = 0
  browser.reload(page)
  browser.navigate(page, 'example.org')
  expect(fake.calls).toEqual([`reload ${page}`, `navigate ${page} https://example.org/`])
  expect(() => browser.closePage(page)).toThrow(code('page_closed'))
  await agents.giveBack(id)
  expect(() => browser.back(page)).toThrow(code('page_closed'))
})

test("finishing while keeping the pages makes them the user's, and the agent can no longer use them", async () => {
  const { agents, id, view } = await rig()
  await agents.keep(id)
  expect(view()).toMatchObject({ state: 'user', kept: true })
  expect(agents.list({ me: 's1' })).toEqual([])
  expect(() => agents.start(id)).toThrow(code('space_closed'))
  await expect(agents.wait(id, 10, live())).rejects.toThrow(code('space_closed'))
  await expect(agents.end(id)).rejects.toThrow(code('space_closed'))
  await expect(agents.giveBack(id)).rejects.toThrow(code('space_closed'))
  await agents.finish(id)
  expect(agents.list({ me: 's1' })).toEqual([])
})

test('an agent cannot finish a space the user controls', async () => {
  const { agents, id } = await rig()
  await agents.take(id)
  await expect(agents.end(id)).rejects.toThrow(code('user_in_control'))
  await agents.giveBack(id)
  agents.handoff(id, 'check')
  const waiting = agents.wait(id, 5000, live())
  await agents.end(id)
  await expect(waiting).rejects.toThrow(code('space_closed'))
})

test('a permission request from a page in a run is put to the user', async () => {
  const { agents, id, run, view, fake } = await rig()
  const page = `${id}-p1`
  const ask = fake.events.permission(page, 'app.example.com', ['geolocation'])
  expect(view()).toMatchObject({
    state: 'waiting',
    ask: { kind: 'permission', site: 'app.example.com', what: ['geolocation'] },
  })
  await agents.answer(id, view().ask!.id, true)
  expect(await ask).toBe(true)
  expect((await agents.wait(id, 10, live())).answer).toMatchObject({ kind: 'permission' })
  run.end()
  // A request made while the agent is not using it does not stop the space.
  expect(await fake.events.permission(page, 'app.example.com', ['camera'])).toBeUndefined()
  expect(view().state).toBe('agent')
  const again = agents.start(id)
  const second = fake.events.permission(page, 'app.example.com', ['camera'])
  await agents.take(id)
  // Taking over without answering is not remembered as a refusal.
  expect(await second).toBeUndefined()
  again.end()
})

test('a new window opened in a space that was taken over belongs to the user', async () => {
  const { agents, id, view, fake } = await rig()
  await agents.take(id)
  fake.calls.length = 0
  expect(fake.events.popup(`${id}-p1`, 'https://accounts.example/', false)).toBe(`${id}-p2`)
  fake.events.opened(`${id}-p2`)
  await expect.poll(() => view().pages.length).toBe(2)
  await agents.giveBack(id)
  expect(fake.calls.filter((c) => c === 'driver agent')).toHaveLength(2)
})

test('the error of a stopped run is told before the error of what it was doing', async () => {
  const { agents, id, run, hang } = await rig()
  hang()
  const going = agents.act(run.id, snapshot).catch((e: unknown) => e)
  await new Promise((r) => setTimeout(r, 5))
  agents.handoff(id, 'help')
  expect(await going).toBeInstanceOf(ActionError)
  expect(await going).toMatchObject({ code: 'waiting_approval' })
})

test('a page stays when it is taken over or asks for a permission while opening', async () => {
  for (const how of ['take', 'permission'] as const) {
    const { agents, id, run, view, hang, fake } = await rig()
    hang()
    const going = agents.act(run.id, { open: 'https://slow.example/' }).catch((e: unknown) => e)
    await new Promise((r) => setTimeout(r, 5))
    if (how === 'take') await agents.take(id)
    else void fake.events.permission(`${id}-p2`, 'slow.example', ['geolocation'])
    expect(await going).toMatchObject({ code: how === 'take' ? 'user_in_control' : 'waiting_approval' })
    expect(view().pages.map((p) => p.id)).toEqual([`${id}-p1`, `${id}-p2`])
  }
  // If the run simply ended, the half-opened page is cleaned up.
  const { agents, id, run, view, hang } = await rig()
  hang()
  const going = agents.act(run.id, { open: 'https://slow.example/' }).catch((e: unknown) => e)
  await new Promise((r) => setTimeout(r, 5))
  run.end()
  await going
  expect(view().pages).toHaveLength(1)
  await agents.finish(id)
})

test('can take over and give back even when a page does not answer', async () => {
  const { agents, id, run, view, pass, fake } = await rig()
  run.end()
  pass(31 * MIN)
  agents.sweep()
  let wake!: () => void
  const stuck = new Promise<void>((r) => (wake = r))
  fake.host.cdp = async () => (await stuck, cdp)
  fake.calls.length = 0
  await agents.take(id)
  expect(view().state).toBe('user')
  await agents.giveBack(id)
  expect(view().state).toBe('agent')
  // Even a late answer only adjusts to the side in control now.
  wake()
  await expect.poll(() => fake.calls.filter((c) => c.startsWith('driver'))).toEqual(['driver agent'])
}, 15_000)

test('an approval being copied cannot be answered again', async () => {
  const { agents, id, view, fake } = await rig()
  agents.login(id, 'example.com')
  const { ask } = view()
  let done!: (n: number) => void
  fake.host.copyLogin = () => new Promise((r) => (done = r))
  const allowed = agents.answer(id, ask!.id, true)
  await expect(agents.answer(id, ask!.id, false)).rejects.toThrow(code('request_gone'))
  done(1)
  await allowed
  expect(await agents.wait(id, 10, live())).toMatchObject({ answer: { kind: 'login' } })
})

afterEach(() => void vi.useRealTimers())

test('if nobody listens for 5 seconds after giving back, it tells once', async () => {
  const { agents, id, run, told } = await rig()
  run.end()
  vi.useFakeTimers()
  await agents.take(id)
  await agents.giveBack(id)
  await vi.advanceTimersByTimeAsync(4900)
  expect(told).toEqual([])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(told).toEqual([{ id, name: 'Research', me: 's1', why: 'handoff' }])
  // The result stays after it is told.
  expect((await agents.wait(id, 0, live())).answer).toEqual({ kind: 'handoff' })
})

test('does not tell when a waiting command heard it, the agent acted, or it was taken over again', async () => {
  const { agents, id, run, told, pass } = await rig()
  run.end()
  vi.useFakeTimers()
  await agents.take(id)
  const waiting = agents.wait(id, 60_000, live())
  await agents.giveBack(id)
  expect((await waiting).answer).toEqual({ kind: 'handoff' })
  await vi.advanceTimersByTimeAsync(6000)
  await agents.take(id)
  await agents.giveBack(id)
  pass(1000)
  agents.start(id).end()
  await vi.advanceTimersByTimeAsync(6000)
  await agents.take(id)
  await agents.giveBack(id)
  await agents.take(id)
  await vi.advanceTimersByTimeAsync(6000)
  await agents.giveBack(id)
  await agents.finish(id)
  await vi.advanceTimersByTimeAsync(6000)
  expect(told).toEqual([])
})

test('also tells about an allowed or refused request', async () => {
  const { agents, id, run, told, view } = await rig()
  run.end()
  vi.useFakeTimers()
  for (const allow of [true, false]) {
    agents.login(id, 'example.com')
    await agents.answer(id, view().ask!.id, allow)
    await vi.advanceTimersByTimeAsync(6000)
    await agents.wait(id, 0, live()).catch(() => {})
  }
  expect(told.map((t) => t.why)).toEqual(['answer', 'answer'])
})
