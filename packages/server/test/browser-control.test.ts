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
    measure: () => Promise.reject(new Error('재지 않는다')),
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
  const { id } = agents.create({ name: '조사', me: 's1' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'https://app.example.com/login' })
  fake.events.state(`${id}-p1`, { url: 'https://app.example.com/login', title: '로그인', loading: false })
  fake.calls.length = 0
  const view = () => browser.snapshot().spaces.find((s) => s.id === id)!
  /** 신호가 올 때까지 끝나지 않는 동작. */
  const hang = () =>
    next.push((_a, signal) => new Promise((_r, no) => signal.addEventListener('abort', () => no(signal.reason))))
  return { fake, browser, agents, told, id, run, view, hang, pass: (ms: number) => (now += ms) }
}

test('가져오면 하던 동작과 남은 동작이 모두 멈추고, 돌려줘도 그 실행은 살아나지 않는다', async () => {
  const { agents, id, run, view, hang, fake } = await rig()
  hang()
  const going = agents.act(run.id, { page: 'p1', action: { do: 'click', target: '@1' } })
  await new Promise((r) => setTimeout(r, 5))
  const took = agents.take(id)
  // 누르는 즉시 막힌다. 페이지를 옮기는 일을 기다리지 않는다.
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

test('원격 화면에서 가져오고, 맥과 원격 사이를 오가다 돌려준다', async () => {
  const { agents, id, run, view, fake } = await rig()
  const touch = () => agents.input(`${id}-p1`, { type: 'text', text: '가' })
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

test('돌려주는 사이 다른 화면이 가져가면 그쪽이 조작한다', async () => {
  const { agents, id, view } = await rig()
  await agents.take(id, true)
  const back = agents.giveBack(id)
  const take = agents.take(id)
  await Promise.all([back, take])
  expect(view()).toMatchObject({ state: 'user' })
  expect(view().remote).toBeUndefined()
})

test('로그인을 저장하는 사이 다른 화면이 가져가면 에이전트에게 넘기지 않는다', async () => {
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

test('사용자가 조작하는 동안에는 주소와 제목도 에이전트에게 주지 않는다', async () => {
  const { agents, id } = await rig()
  expect(agents.space(id).pages[0]).toMatchObject({ title: '로그인' })
  await agents.take(id)
  expect(agents.space(id)).toMatchObject({ state: 'user', pages: [{ page: 'p1', url: '', title: '' }] })
  await agents.giveBack(id)
  expect(agents.space(id).pages[0]).toMatchObject({ title: '로그인' })
})

test('넘기면 실행이 멈추고, 이어받았다 돌려주면 기다리던 명령이 끝난다', async () => {
  const { agents, id, run, view } = await rig()
  agents.handoff(id, '로그인이 필요함')
  expect(view()).toMatchObject({ state: 'waiting', ask: { kind: 'handoff', reason: '로그인이 필요함' } })
  await expect(agents.act(run.id, snapshot)).rejects.toThrow(code('waiting_approval'))
  expect(() => agents.handoff(id, '또')).toThrow(code('waiting_approval'))
  expect((await agents.wait(id, 10, live())).space.state).toBe('waiting')
  const waiting = agents.wait(id, 5000, live())
  await agents.take(id)
  expect(view().ask).toBeUndefined()
  await agents.giveBack(id)
  expect(await waiting).toMatchObject({ space: { state: 'agent' }, answer: { kind: 'handoff' } })
})

test('로그인은 승인해야만 그 사이트만 복사한다', async () => {
  const { agents, id, view, fake } = await rig()
  agents.login(id, 'https://app.example.com/x')
  const { ask } = view()
  expect(ask).toMatchObject({ kind: 'login', site: 'example.com' })
  expect(fake.calls).toEqual([])
  const waiting = agents.wait(id, 5000, live())
  await agents.answer(id, ask!.id, true)
  expect(fake.calls).toEqual([`copy me ${id} example.com`])
  expect(await waiting).toMatchObject({ answer: { kind: 'login', site: 'example.com', empty: false } })
  // 다음에는 다시 묻는다.
  agents.login(id, 'example.com')
  expect(view().state).toBe('waiting')
})

test('본 요청이 바뀌었으면 답하지 않는다', async () => {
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

test('거절은 다음 명령에 한 번만 알리고 공간은 남는다', async () => {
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

test('복사하지 못하면 승인 카드가 남고, 저장된 로그인이 없으면 알린다', async () => {
  const { agents, id, view, fake } = await rig()
  agents.login(id, 'example.com')
  const { copyLogin } = fake.host
  fake.host.copyLogin = async () => Promise.reject(new Error('실패'))
  await expect(agents.answer(id, view().ask!.id, true)).rejects.toThrow('실패')
  expect(view().state).toBe('waiting')
  fake.host.copyLogin = copyLogin
  fake.copied = 0
  await agents.answer(id, view().ask!.id, true)
  expect((await agents.wait(id, 10, live())).answer).toMatchObject({ empty: true })
})

test('돌려줄 때 고른 사이트만, 열린 페이지의 것일 때만 저장한다', async () => {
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

test('사용자가 조작하거나 기다리는 공간은 쉬지 않는다', async () => {
  const { agents, id, run, view, pass } = await rig()
  run.end()
  agents.handoff(id, '확인')
  pass(31 * MIN)
  agents.sweep()
  expect(view().pages[0]!.sleeping).toBeUndefined()
  await agents.take(id)
  pass(31 * MIN)
  agents.sweep()
  expect(view().pages[0]!.sleeping).toBeUndefined()
  // 돌려준 때부터 다시 센다.
  await agents.giveBack(id)
  agents.sweep()
  expect(view().pages[0]!.sleeping).toBeUndefined()
  pass(31 * MIN)
  agents.sweep()
  expect(view().pages[0]!.sleeping).toBe(true)
  // 쉬던 공간을 가져오면 페이지를 다시 연다.
  await agents.take(id)
  expect(view().pages[0]!.sleeping).toBeUndefined()
})

test('가져온 공간의 페이지만 화면에서 움직일 수 있다', async () => {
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

test('페이지를 남기고 끝내면 사용자의 것이 되고, 에이전트는 더 쓰지 못한다', async () => {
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

test('에이전트는 사용자가 조작하는 공간을 끝낼 수 없다', async () => {
  const { agents, id } = await rig()
  await agents.take(id)
  await expect(agents.end(id)).rejects.toThrow(code('user_in_control'))
  await agents.giveBack(id)
  agents.handoff(id, '확인')
  const waiting = agents.wait(id, 5000, live())
  await agents.end(id)
  await expect(waiting).rejects.toThrow(code('space_closed'))
})

test('실행 중인 페이지의 권한 요청은 사용자에게 묻는다', async () => {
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
  // 에이전트가 쓰지 않을 때의 요청으로는 공간을 멈추지 않는다.
  expect(await fake.events.permission(page, 'app.example.com', ['camera'])).toBeUndefined()
  expect(view().state).toBe('agent')
  const again = agents.start(id)
  const second = fake.events.permission(page, 'app.example.com', ['camera'])
  await agents.take(id)
  // 답하지 않고 가져가면 거절로 기억하지 않는다.
  expect(await second).toBeUndefined()
  again.end()
})

test('가져온 공간에서 뜬 새 창은 사용자 것으로 붙는다', async () => {
  const { agents, id, view, fake } = await rig()
  await agents.take(id)
  fake.calls.length = 0
  expect(fake.events.popup(`${id}-p1`, 'https://accounts.example/', false)).toBe(`${id}-p2`)
  fake.events.opened(`${id}-p2`)
  await expect.poll(() => view().pages.length).toBe(2)
  await agents.giveBack(id)
  expect(fake.calls.filter((c) => c === 'driver agent')).toHaveLength(2)
})

test('멈춘 실행의 오류는 하던 일의 오류보다 먼저 알린다', async () => {
  const { agents, id, run, hang } = await rig()
  hang()
  const going = agents.act(run.id, snapshot).catch((e: unknown) => e)
  await new Promise((r) => setTimeout(r, 5))
  agents.handoff(id, '도움')
  expect(await going).toBeInstanceOf(ActionError)
  expect(await going).toMatchObject({ code: 'waiting_approval' })
})

test('여는 중에 가져오거나 권한을 물어도 그 페이지는 남는다', async () => {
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
  // 실행이 그냥 끝났으면 열다 만 페이지를 치운다.
  const { agents, id, run, view, hang } = await rig()
  hang()
  const going = agents.act(run.id, { open: 'https://slow.example/' }).catch((e: unknown) => e)
  await new Promise((r) => setTimeout(r, 5))
  run.end()
  await going
  expect(view().pages).toHaveLength(1)
  await agents.finish(id)
})

test('답하지 않는 페이지가 있어도 가져오고 돌려줄 수 있다', async () => {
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
  // 늦게 답해도 지금 조작하는 쪽에만 맞춘다.
  wake()
  await expect.poll(() => fake.calls.filter((c) => c.startsWith('driver'))).toEqual(['driver agent'])
}, 15_000)

test('복사하는 중인 승인은 다시 답할 수 없다', async () => {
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

test('돌려준 뒤 5초 동안 아무도 듣지 않으면 한 번 알린다', async () => {
  const { agents, id, run, told } = await rig()
  run.end()
  vi.useFakeTimers()
  await agents.take(id)
  await agents.giveBack(id)
  await vi.advanceTimersByTimeAsync(4900)
  expect(told).toEqual([])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(told).toEqual([{ id, name: '조사', me: 's1', why: 'handoff' }])
  // 알린 뒤에도 결과는 남아 있다.
  expect((await agents.wait(id, 0, live())).answer).toEqual({ kind: 'handoff' })
})

test('기다리던 명령이 들었거나, 에이전트가 움직였거나, 다시 가져갔으면 알리지 않는다', async () => {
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

test('요청을 허용하거나 거절한 것도 알린다', async () => {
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
