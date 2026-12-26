import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ActionError, type ActionResult } from '@pitter/browser'
import type { BrowserPageAction, CliCaptured } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, onTestFinished, test } from 'vitest'
import { BrowserAgents, type Driver } from '../src/browser/browser-agent.js'
import { BrowserService } from '../src/browser/browser.js'
import { mountCaptureCliRoutes } from '../src/capture/capture-routes.js'
import { Captures, type CaptureMenus } from '../src/capture/captures.js'
import { fakeBrowser } from './fake-browser.js'

const SCREENS = [
  { id: 'home', name: { ko: '홈', en: 'Home' }, ready: 'loc=css:.rail' },
  {
    id: 'phone',
    name: { ko: '폰', en: 'Phone' },
    query: { device: '1' },
    size: { width: 390, height: 844 },
    steps: [{ do: 'click', target: 'text=열기' }],
    ready: 'text=준비',
  },
]

function rig(opts: { web?: false; menus?: CaptureMenus } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pitter-capture-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'index.html'), '<p>화면</p>')
  writeFileSync(join(root, 'demo-screens.json'), JSON.stringify(SCREENS))
  const fake = fakeBrowser()
  const settings = new Map<string, unknown>()
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, v),
  }
  const did: string[] = []
  const urls: string[] = []
  const hook: { run?: (a: BrowserPageAction, signal: AbortSignal) => Promise<ActionResult | void> } = {}
  const driver: Driver = {
    run: async (a, signal) => {
      if (a.do === 'goto') urls.push(a.url)
      did.push('target' in a && a.target ? `${a.do} ${a.target}` : a.do)
      return (await hook.run?.(a, signal)) || { receipt: a.do === 'screenshot' ? { value: 'cG5n' } : {} }
    },
    measure: () => Promise.reject(new Error('재지 않는다')),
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
  let clock = 0
  const app = new Hono()
  mountCaptureCliRoutes(
    app,
    new Captures(agents, {
      webRoot: opts.web === false ? undefined : root,
      menus: opts.menus,
      now: () => (clock += 10),
    }),
  )
  const answer = async (r: Response) => ({
    status: r.status,
    body: (await r.json()) as CliCaptured & { code?: string; message?: string },
  })
  return {
    fake,
    did,
    urls,
    hook,
    get: async (path: string) => answer(await app.request(path)),
    shot: async (body: object, signal?: AbortSignal) =>
      answer(
        await app.request('/capture/shot', {
          method: 'POST',
          body: JSON.stringify(body),
          ...(signal ? { signal } : {}),
        }),
      ),
    spaces: () => service.snapshot().spaces.map((s) => s.name),
    closed: () => expect(Promise.all(urls.map((u) => fetch(u)))).rejects.toThrow(),
  }
}
const until = async (ok: () => boolean) => {
  while (!ok()) await new Promise((r) => setTimeout(r, 1))
}

test('화면의 동작, 준비 확인, 시킨 동작 순서로 하고 끝을 한 장 더 찍는다', async () => {
  const t = rig()
  t.hook.run = async (a) => {
    // 찍는 동안에는 임시 서버가 화면을 준다.
    if (a.do === 'goto') expect((await fetch(a.url)).status).toBe(200)
  }
  const steps = [{ do: 'screenshot' }, { do: 'click', target: 'text=다음' }]
  const { status, body } = await t.shot({ screen: 'phone', lang: 'en', skin: 'navy', theme: 'light', steps })
  expect(status).toBe(200)
  expect(body).toEqual({
    screen: 'phone',
    name: 'Phone',
    size: { width: 390, height: 844 },
    shots: [
      { png: 'cG5n', at: 10 },
      { png: 'cG5n', at: 20 },
    ],
  })
  expect(t.did).toEqual([
    'goto',
    'click text=열기',
    'waitForSelector text=준비',
    'screenshot',
    'click text=다음',
    'screenshot',
  ])
  expect(Object.fromEntries(new URL(t.urls[0]!).searchParams)).toEqual({
    mock: '1',
    lang: 'en',
    device: '1',
    skin: 'navy',
    theme: 'light',
  })
  // 크기를 먼저 바꾸고 연다.
  const at = (s: string) => t.fake.calls.findIndex((c) => c.includes(s))
  expect(at('390x844')).toBeLessThan(at('open '))
  expect(t.spaces()).toEqual([])
  await t.closed()
})

test('모르는 화면이면 열지 않고 쓸 수 있는 화면을 알린다', async () => {
  const t = rig()
  expect(await t.shot({ screen: 'none' })).toMatchObject({
    status: 404,
    body: { code: 'not_found', message: expect.stringContaining('home, phone') },
  })
  expect(t.fake.calls.some((c) => c.startsWith('open'))).toBe(false)
  expect((await t.get('/capture/screens')).body).toMatchObject({
    screens: [{ id: 'home', size: { width: 1440, height: 900 } }, { id: 'phone' }],
  })
  expect(await rig({ web: false }).get('/capture/screens')).toMatchObject({ status: 404, body: { code: 'not_found' } })
})

test('준비되지 않거나 동작에 실패하면 사진 없이 이유를 알리고 치운다', async () => {
  const t = rig()
  t.hook.run = async (a) => {
    if (a.do === 'waitForSelector' || a.do === 'fill') throw new ActionError('timeout', '시간이 지났다')
  }
  expect(await t.shot({ screen: 'home' })).toMatchObject({ status: 409, body: { code: 'timeout' } })
  expect(t.did).not.toContain('screenshot')
  t.hook.run = async (a) => {
    if (a.do === 'fill') throw new ActionError('timeout', '시간이 지났다')
  }
  const { body } = await t.shot({
    screen: 'home',
    steps: [{ do: 'screenshot' }, { do: 'fill', target: 'text=이름', text: '비밀 글' }],
  })
  expect(body).toEqual({ code: 'timeout', message: '2번째 동작(fill)에서 멈췄다: 시간이 지났다' })
  expect(t.spaces()).toEqual([])
  await t.closed()
})

test('연결이 끊기면 멈추고 치우며, 기다리던 것은 시작하지 않는다', async () => {
  const t = rig()
  const [first, second] = [new AbortController(), new AbortController()]
  t.hook.run = (a, signal) =>
    a.do === 'waitForSelector'
      ? new Promise((_r, bad) => signal.addEventListener('abort', () => bad(new Error('멈춤'))))
      : Promise.resolve()
  const one = t.shot({ screen: 'home' }, first.signal)
  const two = t.shot({ screen: 'phone' }, second.signal)
  await until(() => t.did.some((d) => d.startsWith('waitForSelector')))
  second.abort()
  first.abort()
  await Promise.all([one, two])
  expect(t.urls).toHaveLength(1)
  expect(t.spaces()).toEqual([])
  await t.closed()
  delete t.hook.run
  expect((await t.shot({ screen: 'home' })).status).toBe(200)
})

test('두 요청이 겹치면 차례로 찍는다', async () => {
  const t = rig()
  await Promise.all([t.shot({ screen: 'home' }), t.shot({ screen: 'phone' })])
  expect(t.did).toEqual([
    'goto',
    'waitForSelector loc=css:.rail',
    'screenshot',
    'goto',
    'click text=열기',
    'waitForSelector text=준비',
    'screenshot',
  ])
})

test('메뉴는 데스크톱 앱에서만 읽는다', async () => {
  expect(await rig().get('/capture/menu/app')).toMatchObject({ status: 404 })
  const t = rig({ menus: (which, lang) => [{ label: `${which} ${lang}`, enabled: true }] })
  expect((await t.get('/capture/menu/tray?lang=en')).body).toEqual({ menu: [{ label: 'tray en', enabled: true }] })
  expect(await t.get('/capture/menu/none')).toMatchObject({ status: 400 })
})
