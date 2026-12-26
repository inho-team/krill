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
  { id: 'home', name: { ko: 'Home', en: 'Home' }, ready: 'loc=css:.rail' },
  {
    id: 'phone',
    name: { ko: 'Phone', en: 'Phone' },
    query: { device: '1' },
    size: { width: 390, height: 844 },
    steps: [{ do: 'click', target: 'text=Open' }],
    ready: 'text=Ready',
  },
]

function rig(opts: { web?: false; menus?: CaptureMenus } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pitter-capture-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'index.html'), '<p>screen</p>')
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
    measure: () => Promise.reject(new Error('not measured')),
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

test('runs the screen steps, the ready check, then the requested steps, and takes a last picture', async () => {
  const t = rig()
  t.hook.run = async (a) => {
    // The temporary server is up during the capture.
    if (a.do === 'goto') expect((await fetch(a.url)).status).toBe(200)
  }
  const steps = [{ do: 'screenshot' }, { do: 'click', target: 'text=Next' }]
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
    'click text=Open',
    'waitForSelector text=Ready',
    'screenshot',
    'click text=Next',
    'screenshot',
  ])
  expect(Object.fromEntries(new URL(t.urls[0]!).searchParams)).toEqual({
    mock: '1',
    lang: 'en',
    device: '1',
    skin: 'navy',
    theme: 'light',
  })
  // The size is set before opening.
  const at = (s: string) => t.fake.calls.findIndex((c) => c.includes(s))
  expect(at('390x844')).toBeLessThan(at('open '))
  expect(t.spaces()).toEqual([])
  await t.closed()
})

test('names the available screens for an unknown one, without opening anything', async () => {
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

test('reports the reason without pictures and cleans up when a step or the ready check fails', async () => {
  const t = rig()
  t.hook.run = async (a) => {
    if (a.do === 'waitForSelector' || a.do === 'fill') throw new ActionError('timeout', 'timed out')
  }
  expect(await t.shot({ screen: 'home' })).toMatchObject({ status: 409, body: { code: 'timeout' } })
  expect(t.did).not.toContain('screenshot')
  t.hook.run = async (a) => {
    if (a.do === 'fill') throw new ActionError('timeout', 'timed out')
  }
  const { body } = await t.shot({
    screen: 'home',
    steps: [{ do: 'screenshot' }, { do: 'fill', target: 'text=Name', text: 'secret text' }],
  })
  expect(body).toEqual({ code: 'timeout', message: 'Stopped at step 2 (fill): timed out' })
  expect(t.spaces()).toEqual([])
  await t.closed()
})

test('stops and cleans up on disconnect, and never starts a waiting request', async () => {
  const t = rig()
  const [first, second] = [new AbortController(), new AbortController()]
  t.hook.run = (a, signal) =>
    a.do === 'waitForSelector'
      ? new Promise((_r, bad) => signal.addEventListener('abort', () => bad(new Error('stopped'))))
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

test('takes overlapping requests one after the other', async () => {
  const t = rig()
  await Promise.all([t.shot({ screen: 'home' }), t.shot({ screen: 'phone' })])
  expect(t.did).toEqual([
    'goto',
    'waitForSelector loc=css:.rail',
    'screenshot',
    'goto',
    'click text=Open',
    'waitForSelector text=Ready',
    'screenshot',
  ])
})

test('reads menus only in the desktop app', async () => {
  expect(await rig().get('/capture/menu/app')).toMatchObject({ status: 404 })
  const t = rig({ menus: (which, lang) => [{ label: `${which} ${lang}`, enabled: true }] })
  expect((await t.get('/capture/menu/tray?lang=en')).body).toEqual({ menu: [{ label: 'tray en', enabled: true }] })
  expect(await t.get('/capture/menu/none')).toMatchObject({ status: 400 })
})
