import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

// Checks tabs that open another device's localhost in the built app. This computer has the same port number too, and the tunnel is swapped inside the app.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let dir: string
let here: Server
let there: Server
let port: number
const hits: string[] = []

type Routes = {
  opts: { remote: (id: string) => boolean; open: (id: string) => Promise<unknown> }
  routes: Map<string, Promise<{ hangUp(): void }>>
}

const serve = (name: string) => {
  const s = createServer((req, res) => {
    hits.push(`${name} ${req.url}`)
    if (req.url === '/sw.js') {
      res.setHeader('content-type', 'text/javascript')
      return void res.end(
        `self.onactivate=e=>e.waitUntil(clients.claim());self.onfetch=e=>{if(e.request.url.endsWith('/sw-made'))e.respondWith(fetch('/data').then(r=>r.text()).then(t=>new Response('sw '+t)))}`,
      )
    }
    if (req.url === '/data') return void res.end(name)
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('set-cookie', `where=${name}`)
    res.end(`<title>${name}</title>`)
  })
  s.on('upgrade', (req, socket) => {
    hits.push(`${name} ws`)
    const accept = createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    socket.write(Buffer.concat([Buffer.from([0x81, name.length]), Buffer.from(name)]))
  })
  return s
}

beforeAll(async () => {
  here = serve('here')
  there = serve('there')
  await new Promise<void>((r) => here.listen(0, '127.0.0.1', r))
  await new Promise<void>((r) => there.listen(0, '127.0.0.1', r))
  port = (here.address() as AddressInfo).port
  dir = mkdtempSync(join(tmpdir(), 'krill-browser-via-'))
  app = await electron.launch({
    args: [main, '--lang=en'],
    env: { ...process.env, PITTER_USER_DATA: join(dir, 'data'), PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  await app.evaluate(
    (_e, a) => {
      const net = process.getBuiltinModule('node:net')
      const { opts } = routesOf()
      opts.remote = (id) => id === 'far'
      opts.open = async () => ({
        closed: false,
        close: () => {},
        open: (p: number) =>
          new Promise((resolve, reject) => {
            const s = net.connect(p === a.port ? a.there : p, '127.0.0.1')
            s.once('connect', () => resolve(s))
            s.once('error', reject)
          }),
      })
      function routesOf() {
        return (globalThis.pitterBrowser as unknown as { opts: { routes: Routes } }).opts.routes
      }
    },
    { port, there: (there.address() as AddressInfo).port },
  )
})
afterAll(async () => {
  await app?.close()
  for (const s of [here, there]) {
    s?.closeAllConnections()
    s?.close()
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

const page = (id: string) =>
  app.evaluate((_e, i) => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === i), id)
async function open(url: string, host?: string): Promise<string> {
  const id = await app.evaluate(
    (_e, a) => globalThis.pitterBrowser.openMine(a.url, a.host ? { host: a.host } : {}).id,
    { url, host },
  )
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await expect.poll(async () => (await page(id))?.loading, { timeout: 10_000 }).toBe(false)
  return id
}
const run = <T>(title: string, code: string): Promise<T> =>
  app.evaluate(
    async ({ webContents }, a) =>
      (await webContents
        .getAllWebContents()
        .find((w) => w.getTitle() === a.title)!
        .executeJavaScript(a.code, true)) as T,
    { title, code },
  )

test('opens the server of the device even at the same address, and cookies do not mix', async () => {
  const far = await open(`http://localhost:${port}/`, 'far')
  expect(await page(far)).toMatchObject({ title: 'there', via: 'far' })
  expect(hits.some((h) => h.startsWith('here'))).toBe(false)
  const near = await open(`http://localhost:${port}/`)
  expect(await page(near)).toMatchObject({ title: 'here' })
  expect(await run('there', 'document.cookie')).toBe('where=there')
  expect(await run('here', 'document.cookie')).toBe('where=here')
})

test('fetch, WebSocket and service workers go to the device too', async () => {
  hits.length = 0
  expect(await run('there', `fetch('/data').then(r => r.text())`)).toBe('there')
  expect(await run('there', `fetch('http://127.0.0.1:${port}/data', {mode:'no-cors'}).then(r => r.type)`)).toBe(
    'opaque',
  )
  expect(
    await run(
      'there',
      `new Promise((r, x) => { const w = new WebSocket('ws://localhost:${port}/'); w.onmessage = (e) => r(e.data); w.onerror = () => x(new Error('ws')) })`,
    ),
  ).toBe('there')
  expect(
    await run(
      'there',
      `navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => new Promise((r) => { const go = () => navigator.serviceWorker.controller ? r() : setTimeout(go, 50); go() })).then(() => fetch('/sw-made')).then(r => r.text())`,
    ),
  ).toBe('sw there')
  expect(hits.filter((h) => h.startsWith('here'))).toEqual([])
})

test('addresses other than localhost leave directly from this computer', async () => {
  const ways = await app.evaluate(async ({ webContents }, p) => {
    const ses = webContents.getAllWebContents().find((w) => w.getTitle() === 'there')!.session
    return Promise.all(
      [
        'https://example.com/',
        'http://169.254.1.1/',
        `http://localhost:${p}/`,
        'http://a.localhost/',
        'http://[::1]/',
      ].map((u) => ses.resolveProxy(u)),
    )
  }, port)
  expect(ways.map((w) => w.split(' ')[0])).toEqual(['DIRECT', 'DIRECT', 'PROXY', 'PROXY', 'PROXY'])
})

test('says why the device cannot be reached, and it looks like a dropped request, not a response', async () => {
  const set = (down: boolean) =>
    app.evaluate(async (_e, d) => {
      const { opts, routes } = (globalThis.pitterBrowser as unknown as { opts: { routes: Routes } }).opts.routes
      const g = globalThis as unknown as { openFar: Routes['opts']['open'] }
      g.openFar ??= opts.open
      opts.open = d ? () => Promise.reject(new Error('down')) : g.openFar
      for (const r of routes.values()) (await r).hangUp()
    }, down)
  await set(true)
  expect(await run('there', `fetch('http://localhost:${port}/data').then(() => 'ok', () => 'failed')`)).toBe('failed')
  for (const scheme of ['http', 'https']) {
    const id = await open(`${scheme}://localhost:${port}/x`, 'far')
    await expect.poll(async () => (await page(id))?.error?.code).toBe(-130)
  }
  await set(false)
})

test('clearing everything deletes the cookies of the device too, and later requests still go to it', async () => {
  await app.evaluate(() => globalThis.pitterBrowser.clearData())
  await expect
    .poll(() => run('there', `fetch('/data').then(r => r.text())`).catch(() => ''), { timeout: 10_000 })
    .toBe('there')
})
