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
  /** 다음 동작이 할 일. 없으면 바로 성공한다. */
  const next: ((a: BrowserPageAction, signal: AbortSignal) => Promise<ActionResult>)[] = []
  const driver: Driver = {
    run: async (a, signal) => {
      acts.push(a.do)
      return (await next.shift()?.(a, signal)) ?? { receipt: {} }
    },
    control: async () => {},
    measure: () => Promise.reject(new Error('재지 않는다')),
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

test('같은 세션이나 같은 티켓의 공간만 보여 준다', () => {
  const { agents } = rig()
  const a = agents.create({ name: '요금', ticket: 'PIT-1', me: 's1' })
  const b = agents.create({ name: '문서', me: 's2' })
  expect(agents.list({ me: 's1' }).map((s) => s.id)).toEqual([a.id])
  expect(agents.list({ ticket: 'PIT-1' }).map((s) => s.id)).toEqual([a.id])
  expect(agents.list({ ticket: 'KRL-1' }).map((s) => s.id)).toEqual([a.id])
  expect(agents.list({ ticket: 'x' })).toEqual([])
  expect(agents.list({ me: 's2' }).map((s) => s.id)).toEqual([b.id])
  // 누구인지 모르면 다른 에이전트의 공간을 보여 주지 않는다.
  expect(agents.list({})).toEqual([])
})

test('페이지를 열고 동작하고 닫는다. 이름은 공간 안에서 p1부터다', async () => {
  const { agents, acts, next, fake } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  const opened = await agents.act(run.id, { open: 'localhost:5173' })
  expect(opened).toMatchObject({ page: 'p1', space: { pages: [{ page: 'p1' }], running: true } })
  // 빈 페이지를 먼저 열고 CDP로 이동한다.
  expect(fake.calls[0]).toBe(`open ${id}-p1 agent about:blank`)
  next.push(async () => ({ receipt: { value: '글' } }))
  expect((await agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).receipt.value).toBe('글')
  await agents.act(run.id, { close: 'p1' })
  expect(acts).toEqual(['goto', 'snapshot', 'dispose'])
  await expect(agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).rejects.toThrow(code('page_closed'))
  expect((await agents.act(run.id, { open: 'example.com' })).page).toBe('p2')
})

test('열지 못한 페이지는 남기지 않는다', async () => {
  const { agents, next } = rig()
  const run = agents.start(agents.create({ name: 'a' }).id)
  next.push(async () => Promise.reject(new ActionError('navigation_failed', '열지 못했다')))
  await expect(agents.act(run.id, { open: 'example.com' })).rejects.toThrow(code('navigation_failed'))
  await expect(agents.act(run.id, { open: 'localhost:47800' })).rejects.toThrow(code('blocked_url'))
  expect(agents.space(run.spaceId).pages).toEqual([])
})

test('이동 주소도 Pitter 포트와 파일을 막는다', async () => {
  const { agents, acts } = rig()
  const run = agents.start(agents.create({ name: 'a' }).id)
  await agents.act(run.id, { open: 'example.com' })
  const go = (url: string) => agents.act(run.id, { page: 'p1', action: { do: 'goto', url } })
  await expect(go('http://127.0.0.1:47800/')).rejects.toThrow(code('blocked_url'))
  await expect(go('file:///etc/hosts')).rejects.toThrow(code('bad_url'))
  expect(acts).toEqual(['goto'])
})

test('한 공간은 한 번에 하나만 실행하고, 끝나면 남은 동작을 멈춘다', async () => {
  const { agents, next } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  expect(() => agents.start(id)).toThrow(code('busy'))
  await agents.act(run.id, { open: 'example.com' })
  next.push(
    (_a, signal) =>
      new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new ActionError('run_ended', '끝남')))),
  )
  const pending = agents.act(run.id, { page: 'p1', action: { do: 'click', target: '@1' } })
  await new Promise((r) => setTimeout(r, 5))
  run.end()
  await expect(pending).rejects.toThrow(code('run_ended'))
  await expect(agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).rejects.toThrow(code('run_ended'))
  agents.start(id).end()
})

test('새 창은 동작 결과에 이름으로 담긴다', async () => {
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

test('30분 쉬면 페이지를 내리고, 다음 동작 때 다시 열었다고 알린다', async () => {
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
  expect(r.receipt.notes).toEqual([expect.stringContaining('다시 열었다')])
})

test('동작하는 중에는 오래 걸려도 내리지 않는다', async () => {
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

test('내린 공간은 한도에 세지 않는다', async () => {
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

test('krill을 끄면 다음에 "중단됨"으로 보이고 동작하지 않는다', async () => {
  const first = rig()
  const { id } = first.agents.create({ name: '조사', me: 's1' })
  await first.agents.close()
  await first.service.close()
  const again = rig(first.settings)
  expect(again.agents.list({ me: 's1' })).toEqual([
    { id, name: '조사', state: 'interrupted', running: false, pages: [] },
  ])
  expect(() => again.agents.start(id)).toThrow(code('space_closed'))
  await again.agents.finish(id)
  expect(again.agents.list({ me: 's1' })).toEqual([])
  // 이미 중단된 것은 다음번에 다시 나오지 않는다.
  expect(rig(first.settings).agents.list({ me: 's1' })).toEqual([])
})

test('끝내면 실행을 멈추고 페이지와 저장소를 지운다', async () => {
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

test('기록에는 시간·동작·사이트·결과만 최근 500개를 남긴다', async () => {
  const { agents, next, service } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'https://example.com/secret?token=abc' })
  next.push(async () => Promise.reject(new ActionError('not_found', '없다')))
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

test('페이지가 스스로 닫히거나 멈추면 동작은 page_closed다', async () => {
  const { agents, fake, acts } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'example.com' })
  fake.events.closed(`${id}-p1`)
  await expect.poll(() => acts.at(-1)).toBe('dispose')
  await expect(agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })).rejects.toThrow(code('page_closed'))
})

test('페이지가 패스키를 기다리면 에이전트에게 알리고, 창을 물리치면 요청을 취소한다', async () => {
  const { agents, acts, fake } = rig()
  const { id } = agents.create({ name: 'a' })
  const run = agents.start(id)
  await agents.act(run.id, { open: 'example.com' })
  fake.events.state(`${id}-p1`, { passkey: { id: 'k1', from: 'https://example.com' } })
  const r = await agents.act(run.id, { page: 'p1', action: { do: 'click', target: '@1' } })
  expect(r.receipt.notes?.join()).toContain('https://example.com에서 패스키나 보안 키를 기다린다')
  await agents.act(run.id, { page: 'p1', action: { do: 'dialog', accept: false } })
  expect(fake.calls.at(-1)).toContain('passkey')
  // 기다리는 것이 없으면 전처럼 경고 창에 답한다.
  expect(acts).toEqual(['goto', 'click'])
  fake.events.state(`${id}-p1`, { passkey: null })
  await agents.act(run.id, { page: 'p1', action: { do: 'dialog', accept: false } })
  expect(acts.at(-1)).toBe('dialog')
})

test('실행 중인 공간만 재고, 사용자가 가져가면 멈춘다', async () => {
  const { agents, driver } = rig()
  const s = agents.create({ name: '검사' })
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
  // 돌려받은 뒤에도 끊긴 실행으로는 재지 못한다.
  await agents.giveBack(s.id)
  await expect(agents.measure(run.id, 'p1', size, true)).rejects.toEqual(code('user_in_control'))
  run.end()
  await expect(agents.measure(run.id, 'p1', size, true)).rejects.toEqual(code('run_ended'))
})
