import type { ActionResult } from '@pitter/browser'
import type { BrowserPageAction, CliDesignChecked, Measured } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { BrowserAgents, type Driver } from '../src/browser/browser-agent.js'
import { BrowserService } from '../src/browser/browser.js'
import { DesignChecks } from '../src/design/design-check.js'
import { mountDesignCliRoutes } from '../src/design/design-routes.js'
import { fakeBrowser } from './fake-browser.js'

const URL = 'http://localhost:5173/'
const sizes = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]
const base = { sizes, rules: ['contrast', 'focus'], palette: null }

function rig() {
  const fake = fakeBrowser()
  const settings = new Map<string, unknown>()
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, v),
  }
  const did: string[] = []
  const hooks: {
    run?: (a: BrowserPageAction, signal: AbortSignal) => Promise<ActionResult> | undefined
    measure?: (focus: boolean, signal: AbortSignal) => Promise<Partial<Measured>> | undefined
  } = {}
  const driver: Driver = {
    run: async (a, signal) => {
      did.push(a.do)
      return (await hooks.run?.(a, signal)) ?? { receipt: a.do === 'screenshot' ? { value: 'cG5n' } : {} }
    },
    measure: async (size, focus, signal) => {
      did.push(`measure ${size.width}${focus ? ' focus' : ''}`)
      return {
        url: `${URL}login`,
        size,
        document: { width: size.width, client: size.width, wide: [] },
        nodes: [],
        focus: focus ? [{ selector: '#a', shape: 'button', text: '저장', changed: false }] : [],
        skipped: { frames: 0, canvas: 0, nodes: 0, focus: false },
        ...(await hooks.measure?.(focus, signal)),
      }
    },
    control: async () => {},
    pickOne: async () => undefined,
    stepOne: async () => undefined,
    pickAt: async () => undefined,
    stepAt: async () => undefined,
    mark: async () => {},
    input: () => {},
    dispose: () => {},
  }
  const service = new BrowserService({ store, host: fake.host, pitterPorts: () => [47800] })
  const agents = new BrowserAgents({ browser: service, store, attach: async () => driver })
  const app = new Hono()
  mountDesignCliRoutes(app, new DesignChecks(agents))
  const post = async (body: object, signal?: AbortSignal) => {
    const r = await app.request('/design/check', {
      method: 'POST',
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    })
    return { status: r.status, body: (await r.json()) as CliDesignChecked & { code?: string; message?: string } }
  }
  const spaces = () => service.snapshot().spaces.map((s) => s.id)
  const resizes = () => fake.calls.filter((c) => c.startsWith('resize')).map((c) => c.split(' ')[2])
  return { fake, agents, hooks, did, post, spaces, resizes }
}
const until = async (ok: () => boolean) => {
  while (!ok()) await new Promise((r) => setTimeout(r, 1))
}

test('주소는 크기마다 새 공간에서 열어 재고, 사진 뒤에 Tab을 누르고, 공간을 지운다', async () => {
  const t = rig()
  const { status, body } = await t.post({ url: URL, ...base, waitFor: 'text=준비' })
  expect(status).toBe(200)
  expect(body.report).toMatchObject({
    conditions: { url: URL, sizes: ['1440x900', '390x844'] },
    groups: [{ rule: 'focus', sizes: ['1440x900', '390x844'] }],
  })
  // 로그인 화면으로 옮겨 간 것을 알 수 있다.
  expect(body.shots).toEqual([
    { size: '1440x900', url: `${URL}login`, png: 'cG5n' },
    { size: '390x844', url: `${URL}login`, png: 'cG5n' },
  ])
  const one = (w: number) => ['goto', 'waitForSelector', `measure ${w}`, 'screenshot', `measure ${w} focus`]
  expect(t.did).toEqual([...one(1440), ...one(390)])
  const opened = t.fake.calls.filter((c) => c.startsWith('open ')).map((c) => c.split(' ')[1])
  expect(new Set(opened).size).toBe(2)
  // 크기를 먼저 바꾸고 연다.
  expect(t.fake.calls.findIndex((c) => c.includes('1440x900'))).toBeLessThan(
    t.fake.calls.findIndex((c) => c.startsWith('open ')),
  )
  expect(t.spaces()).toEqual([])
})

test('focus를 보지 않으면 Tab을 누르지 않는다', async () => {
  const t = rig()
  await t.post({ url: URL, ...base, rules: ['contrast'] })
  expect(t.did.some((d) => d.includes('focus'))).toBe(false)
})

test('열기나 재기에 실패해도 공간이 남지 않고 다음 검사가 된다', async () => {
  const t = rig()
  t.hooks.measure = () => Promise.reject(new Error('고장'))
  expect((await t.post({ url: URL, ...base })).status).toBe(500)
  expect(t.spaces()).toEqual([])
  expect(await t.post({ url: 'http://127.0.0.1:47800/', ...base })).toMatchObject({
    status: 400,
    body: { code: 'blocked_url' },
  })
  expect(t.spaces()).toEqual([])
  delete t.hooks.measure
  expect((await t.post({ url: URL, ...base })).status).toBe(200)
})

test('연결이 끊기면 멈추고 공간을 지우며, 기다리던 것은 시작하지 않는다', async () => {
  const t = rig()
  const [first, second] = [new AbortController(), new AbortController()]
  t.hooks.measure = (_f, signal) =>
    new Promise((_r, bad) => signal.addEventListener('abort', () => bad(new Error('멈춤'))))
  const one = t.post({ url: URL, ...base }, first.signal)
  const two = t.post({ url: `${URL}two`, ...base }, second.signal)
  await until(() => t.did.includes('measure 1440'))
  second.abort()
  first.abort()
  await Promise.all([one, two])
  expect(t.spaces()).toEqual([])
  expect(t.fake.calls.some((c) => c.includes('two'))).toBe(false)
  delete t.hooks.measure
  expect((await t.post({ url: URL, ...base })).status).toBe(200)
})

test('이미 연 공간은 남기고 크기만 되돌린다. 실행 중이면 busy다', async () => {
  const t = rig()
  const { id } = t.agents.create({ name: '조사' })
  const run = t.agents.start(id)
  await t.agents.act(run.id, { open: URL })
  const q = { space: id, page: 'p1', ...base }
  expect(await t.post(q)).toMatchObject({ status: 409, body: { code: 'busy' } })
  run.end()
  expect(t.resizes()).toEqual([])
  const { body } = await t.post(q)
  expect(body.report.conditions.url).toBe(`${URL}login`)
  expect(t.resizes()).toEqual(['1440x900', '390x844', '원래'])
  // 공간에 열린 다른 페이지의 상태가 흐트러지지 않게 고른 페이지만 바꾼다.
  expect(t.fake.calls.filter((c) => c.startsWith('resize')).every((c) => c.split(' ')[1] === `${id}-p1`)).toBe(true)
  // 실패해도 되돌린다.
  t.hooks.measure = () => Promise.reject(new Error('고장'))
  expect((await t.post(q)).status).toBe(500)
  expect(t.resizes().at(-1)).toBe('원래')
  expect(t.spaces()).toEqual([id])
  expect(await t.post({ ...q, page: 'p9' })).toMatchObject({ status: 404, body: { code: 'page_closed' } })
})

test('크기를 바꾸는 사이 주소가 바뀌면 섞지 않고 알린다', async () => {
  const t = rig()
  const { id } = t.agents.create({ name: '조사' })
  const run = t.agents.start(id)
  await t.agents.act(run.id, { open: URL })
  run.end()
  let n = 0
  t.hooks.measure = async () => ({ url: `${URL}${n++}` })
  expect(await t.post({ space: id, page: 'p1', ...base })).toMatchObject({
    status: 409,
    body: { code: 'navigation_failed' },
  })
})

test('재는 사이 사용자가 가져가면 user_in_control이고 크기를 건드리지 않는다', async () => {
  const t = rig()
  const { id } = t.agents.create({ name: '조사' })
  const run = t.agents.start(id)
  await t.agents.act(run.id, { open: URL })
  run.end()
  t.hooks.measure = (_f, signal) =>
    new Promise((_r, bad) => signal.addEventListener('abort', () => bad(signal.reason as Error)))
  const work = t.post({ space: id, page: 'p1', ...base })
  await until(() => t.did.includes('measure 1440'))
  await t.agents.take(id)
  expect(await work).toMatchObject({ status: 409, body: { code: 'user_in_control' } })
  expect(t.resizes()).toEqual(['1440x900'])
  expect(t.spaces()).toEqual([id])
})
