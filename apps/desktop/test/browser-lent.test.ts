import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import {
  decodeDeviceFrame,
  UNLOCK_HEADER,
  type BrowserMine,
  type BrowserPage,
  type BrowserScreenInput,
  type BrowserScreenMessage,
  type PickedElement,
} from '@pitter/protocol'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// Connects a registered phone to the external port of the built app, unlocks management, borrows my tab, and returns it.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
const PIN = '482913'
const W = 390
const H = 900
let app: ElectronApplication
let win: Page
let userData: string
let site: Awaited<ReturnType<typeof startSite>>
let ext: string
let token: string
let key: string
const open: WebSocket[] = []

const local = async <T>(method: string, path: string, body?: unknown) =>
  (await win.evaluate(
    async (a) => {
      const { sessionToken } = (window as unknown as { pitter: { sessionToken: string } }).pitter
      const r = await fetch(`/api/v1${a.path}`, {
        method: a.method,
        headers: { authorization: `Bearer ${sessionToken}`, 'content-type': 'application/json' },
        ...(a.body === undefined ? {} : { body: JSON.stringify(a.body) }),
      })
      return (await r.json()) as unknown
    },
    { method, path, body },
  )) as T
const phone = (method: string, path: string, body?: unknown, unlock = true) =>
  fetch(`${ext}/api/v1${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
      ...(unlock && key ? { [UNLOCK_HEADER]: key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
const mine = async (unlock = true) =>
  (await (await phone('GET', '/browser/mine', undefined, unlock)).json()) as BrowserMine
const pageOf = async (id: string) => (await mine()).pages.find((p) => p.id === id)

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'pitter-lent-test-'))
  app = await electron.launch({
    // Clicks must land right even on a screen with permanent scrollbars and a scale of 1 (CI, computers with a mouse).
    args: [main, '--force-device-scale-factor=1', '-AppleShowScrollBars', 'Always'],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  app.context().on('dialog', () => {})
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  const { port } = await local<{ port: number }>('PATCH', '/remote', { enabled: true })
  ext = `http://127.0.0.1:${port}`
  const { code } = await local<{ code: string }>('POST', '/remote/code')
  token = key = ''
  const paired = await phone('POST', '/pair', { code, name: 'Test phone', client: 'app' })
  token = ((await paired.json()) as { token: string }).token
  await local('PUT', '/admin-lock/pin', { pin: PIN })
  key = ((await (await phone('POST', '/unlock/pin', { pin: PIN })).json()) as { token: string }).token
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)
afterEach(async () => {
  for (const ws of open.splice(0)) ws.close()
  for (const p of (await mine()).pages) await local('DELETE', `/browser/pages/${p.id}`)
})

/** One phone screen. */
async function watch(id: string) {
  const ws = new WebSocket(`${ext.replace('http', 'ws')}/api/v1/browser-ws?page=${id}&files=1`, {
    headers: { authorization: `Bearer ${token}` },
  } as unknown as string[])
  open.push(ws)
  ws.binaryType = 'arraybuffer'
  const s = { frames: 0, code: 0, prompt: null as Extract<BrowserScreenMessage, { type: 'prompt' }>['prompt'] }
  ws.onmessage = ({ data }) => {
    if (typeof data !== 'string') return void (decodeDeviceFrame(data as ArrayBuffer), s.frames++)
    const m = JSON.parse(data) as BrowserScreenMessage
    if (m.type === 'prompt') s.prompt = m.prompt
  }
  ws.onclose = (e) => (s.code = e.code)
  await new Promise((r) => (ws.onopen = r))
  const send = (m: BrowserScreenInput) => ws.send(JSON.stringify(m))
  send({ type: 'size', width: W, height: H })
  return Object.assign(s, {
    send,
    tap: (x: number, y: number) => {
      for (const phase of ['begin', 'end'] as const) send({ type: 'touch', phase, x: x / W, y: y / H })
    },
  })
}
const inPage = <T>(url: string, code: string) =>
  app.evaluate(
    async ({ webContents }, a) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes(a.url))
      return wc ? ((await wc.executeJavaScript(a.code)) as T) : undefined
    },
    { url, code },
  )
const openHere = async (path: string) => {
  const { id } = await local<BrowserPage>('POST', '/browser/pages', { url: `${site.url}${path}` })
  await expect.poll(async () => (await pageOf(id))?.loading).toBe(false)
  return id
}
const take = async (id: string) => expect((await phone('POST', `/browser/mine/${id}/take`)).status).toBe(200)

test('puts a file chosen on the phone into the file field of the page', async () => {
  const id = await openHere('/signin')
  await take(id)
  const s = await watch(id)
  await expect.poll(() => inPage('/signin', 'innerWidth')).toBe(W)
  await expect.poll(() => s.frames).toBeGreaterThan(0)
  await inPage('/signin', "window.f = document.querySelector('input[type=file]'); f.multiple = true; 0")
  s.tap(100, 460)
  await expect.poll(() => s.prompt).toMatchObject({ kind: 'file', multiple: true })
  const hold = async (name: string, text: string) => {
    const r = await fetch(`${ext}/api/v1/files?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: text,
    })
    return ((await r.json()) as { id: string }).id
  }
  s.send({ type: 'answer', id: s.prompt!.id, value: [await hold('영수증.txt', '삼천 원'), await hold('b.txt', 'b')] })
  await expect
    .poll(() => inPage('/signin', 'Promise.all([...f.files].map(async (x) => [x.name, await x.text()]))'))
    .toEqual([
      ['영수증.txt', '삼천 원'],
      ['b.txt', 'b'],
    ])
}, 40_000)

test('controls my logged-in tab from the phone and returns it', async () => {
  const id = await openHere('/login?as=kim')
  await local('POST', `/browser/pages/${id}/navigate`, { url: `${site.url}/me` })
  await expect.poll(async () => (await pageOf(id))?.title).toBe('kim kim')
  await local('POST', `/browser/pages/${id}/navigate`, { url: `${site.url}/signin` })
  await expect.poll(async () => (await pageOf(id))?.title).toBe('Sign in')

  // Without unlocking, neither the list nor borrowing works.
  expect(await mine(false)).toEqual({ available: true, pages: [], here: [], locked: true })
  expect((await phone('POST', `/browser/mine/${id}/take`, undefined, false)).status).toBe(403)
  await take(id)
  // A borrowed tab stays visible even when locked again.
  expect(await mine(false)).toMatchObject({ here: [id], pages: [{ id, remote: true }], locked: true })

  const s = await watch(id)
  await expect.poll(() => inPage('/signin', '[innerWidth, innerHeight]')).toEqual([W, H])
  await expect.poll(() => s.frames).toBeGreaterThan(0)
  s.tap(100, 40)
  await expect.poll(() => inPage('/signin', 'document.activeElement.id')).toBe('user')
  s.send({ type: 'text', text: '서하' })
  await expect.poll(() => inPage('/signin', 'user.value')).toBe('서하')
  s.tap(100, 160)
  await expect.poll(() => s.prompt?.kind).toBe('select')
  s.send({ type: 'answer', id: s.prompt!.id, value: [1] })
  await expect.poll(() => inPage('/signin', 'area.value')).toBe('Busan')
  // Dialogs arrive as page info and take the answer from the phone.
  s.tap(100, 340)
  await expect.poll(async () => (await pageOf(id))?.prompt?.kind).toBe('confirm')
  const ask = (await pageOf(id))!.prompt!
  expect((await phone('POST', `/browser/pages/${id}/act`, { do: 'answer', id: ask.id, ok: false })).status).toBe(200)
  await expect.poll(async () => (await pageOf(id))?.prompt).toBeUndefined()

  expect((await phone('POST', `/browser/mine/${id}/return`)).status).toBe(200)
  await expect.poll(() => s.code).toBe(4404)
  expect((await phone('POST', `/browser/pages/${id}/reload`)).status).toBe(404)
  // Blocked pickers are released, and half-typed text remains.
  expect(await inPage('/signin', '[user.value, area.value]')).toEqual(['서하', 'Busan'])
  expect(
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('/signin'))!
      return [wc.debugger.isAttached(), wc.isAudioMuted()]
    }),
  ).toEqual([false, false])
}, 60_000)

test('opens a new tab from the phone, goes to an address in the empty tab, and goes back', async () => {
  const made = await phone('POST', '/browser/mine', { url: 'about:blank' })
  const { page } = (await made.json()) as { page: BrowserPage }
  expect(page.remote).toBe(true)
  const s = await watch(page.id)
  const go = (url: string) => phone('POST', `/browser/pages/${page.id}/navigate`, { url, typed: true })
  expect((await go(`${site.url}/?t=one`)).status).toBe(200)
  await expect.poll(() => s.frames).toBeGreaterThan(0)
  await expect.poll(() => inPage('t=one', 'innerWidth')).toBe(W)
  await go(`${site.url}/?t=two`)
  await expect.poll(async () => (await pageOf(page.id))?.title).toBe('two')
  await phone('POST', `/browser/pages/${page.id}/back`)
  await expect.poll(async () => (await pageOf(page.id))?.title).toBe('one')
  expect((await phone('DELETE', `/browser/mine/${page.id}`, undefined, false)).status).toBe(200)
  expect((await mine()).pages).toEqual([])
  const again = (await (await phone('POST', '/browser/mine/reopen')).json()) as { page: BrowserPage }
  expect(again.page.url).toContain('t=one')
}, 40_000)

test('wakes a sleeping tab, and a new window it opened comes along', async () => {
  const id = await openHere('/signin')
  // A tab visible in the window does not sleep, so put another tab in front.
  const front = await openHere('/?t=front')
  await win.locator(`[data-tab="browser-${front}"] [role=tab]`).click()
  // With Playwright attached, every page looks like it is being captured. Captured tabs are not unloaded.
  await app.evaluate(async ({ webContents }) => {
    for (const w of webContents.getAllWebContents()) w.isBeingCaptured = () => false
    await globalThis.pitterBrowserHost.tick(100_000)
  })
  await expect.poll(async () => (await pageOf(id))?.sleeping).toBe(true)
  await take(id)
  const s = await watch(id)
  await expect.poll(() => s.frames, { timeout: 5000 }).toBeGreaterThan(0)
  await expect.poll(() => inPage('/signin', 'innerWidth')).toBe(W)
  await expect.poll(async () => (await pageOf(id))?.loading).toBe(false)
  s.tap(100, 400)
  await expect.poll(async () => (await mine()).here.length).toBe(2)
  const popup = (await mine()).here.find((x) => x !== id)!
  const p2 = await watch(popup)
  await expect.poll(() => p2.frames).toBeGreaterThan(0)
}, 40_000)

test('clicks land right on a zoomed site too', async () => {
  const id = await openHere('/signin')
  await local('POST', `/browser/pages/${id}/act`, { do: 'zoom', to: 'in' })
  await local('POST', `/browser/pages/${id}/act`, { do: 'zoom', to: 'in' })
  await take(id)
  const s = await watch(id)
  await expect.poll(() => s.frames).toBeGreaterThan(0)
  const at = (await inPage<{ x: number; y: number; z: number }>(
    '/signin',
    '(() => { const r = pw.getBoundingClientRect(); return { x: r.x + 60, y: r.y + 20, z: devicePixelRatio } })()',
  ))!
  const zoom = await app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .find((w) => w.getURL().includes('/signin'))!
      .getZoomFactor(),
  )
  expect(zoom).toBeGreaterThan(1)
  s.tap(at.x * zoom, at.y * zoom)
  await expect.poll(() => inPage('/signin', 'document.activeElement.id')).toBe('pw')
  await inPage('/signin', "pw.style.cssText += ';border:0;border-radius:0;outline:0;background:rgb(255,0,0)'; 0")
  // The image of an element picked by position is also captured at the zoomed size, just that element.
  const picked = await phone('POST', `/browser/pages/${id}/pick/at`, { x: (at.x * zoom) / W, y: (at.y * zoom) / H })
  const { element } = (await picked.json()) as { element: PickedElement }
  expect(element.selector).toContain('pw')
  const seen = await app.evaluate(({ nativeImage }, png) => {
    const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'))
    const { width, height } = image.getSize()
    const bits = image.toBitmap()
    const red = (x: number, y: number) => {
      const i = (Math.floor(y * height) * width + Math.floor(x * width)) * 4
      return bits[i + 2]! > 200 && bits[i]! < 60 && bits[i + 1]! < 60
    }
    return { width, height, red: [red(0.05, 0.1), red(0.95, 0.1), red(0.05, 0.9), red(0.95, 0.9)] }
  }, element.image ?? '')
  // Zoomed in, the right end of the field goes off screen. Only the visible part is captured.
  const real = (await inPage<{ w: number; h: number }>(
    '/signin',
    '(() => { const r = pw.getBoundingClientRect(); return { w: Math.min(document.documentElement.clientWidth, r.right) - r.x, h: r.height } })()',
  ))!
  expect(seen.red).toEqual([true, true, true, true])
  // Images have whole pixels, so on a screen with a scale of 1 the edge can be off by one pixel.
  const scale = seen.width / real.w
  expect(Math.abs(seen.height - real.h * scale)).toBeLessThanOrEqual(1.5)
  await local('POST', `/browser/pages/${id}/act`, { do: 'zoom', to: 'reset' })
}, 40_000)

test('picks elements in a cross-origin iframe and in a scrolled page, and moves to outer elements', async () => {
  const id = await openHere('/signin')
  await take(id)
  const s = await watch(id)
  await expect.poll(() => inPage('/signin', 'innerWidth')).toBe(W)
  await expect.poll(() => s.frames).toBeGreaterThan(0)
  const pick = async (path: string, body: unknown) => {
    const r = await phone('POST', `/browser/pages/${id}/pick/${path}`, body)
    return ((await r.json()) as { element: PickedElement | null }).element
  }
  const inner = await pick('at', { x: 100 / W, y: 280 / H })
  expect(inner).toMatchObject({ selector: expect.stringContaining('inner'), frame: expect.stringContaining('/frame-') })
  expect(inner!.image).toBeTruthy()
  // Even with the iframe and page scrolled, picks what is at the visible position.
  await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('/signin'))!
    await wc.mainFrame.frames[0]!.executeJavaScript(
      "document.body.insertAdjacentHTML('beforeend', '<p id=low style=\"margin:200px 0 0;height:900px\">Below</p>'); scrollTo(0, 400); 0",
    )
  })
  expect((await pick('at', { x: 100 / W, y: 280 / H }))!.selector).toContain('low')
  await inPage('/signin', 'scrollTo(0, 300); 0')
  const pop = await pick('at', { x: 100 / W, y: 100 / H })
  expect(pop!.selector).toContain('pop')
  expect((await pick('step', { from: pop!.ref, to: 'previous' }))!.selector).toContain('go')
  // Buttons on the page are not pressed while picking.
  expect((await mine()).here).toEqual([id])
}, 40_000)

test('taking it back on the computer disconnects the phone and places the tab in the window again', async () => {
  const id = await openHere('/signin')
  const width = () => inPage<number>('/signin', 'innerWidth')
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await expect.poll(width).not.toBe(1280)
  const before = await width()
  await take(id)
  const s = await watch(id)
  await expect.poll(width).toBe(W)
  await expect.poll(() => s.frames).toBeGreaterThan(0)
  await win.getByRole('button', { name: /여기서 보기|View here/ }).click()
  await expect.poll(() => s.code).toBe(4404)
  await expect.poll(async () => (await pageOf(id))?.remote).toBeUndefined()
  await expect.poll(width).toBe(before)
})
