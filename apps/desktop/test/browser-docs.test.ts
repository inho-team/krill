import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

// Checks worktree file previews in the built app. The files come from a fake device made inside the app.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let dir: string
let outside: Server
let out: string
const hits: string[] = []

const PDF = `%PDF-1.1
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>`

beforeAll(async () => {
  outside = createServer((req, res) => {
    hits.push(req.url ?? '')
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end('<title>Outside</title>')
  })
  outside.on('connection', () => hits.push('connection'))
  await new Promise<void>((r) => outside.listen(0, '127.0.0.1', r))
  out = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`
  dir = mkdtempSync(join(tmpdir(), 'krill-browser-docs-'))
  app = await electron.launch({
    args: [main, '--lang=en'],
    env: { ...process.env, PITTER_USER_DATA: join(dir, 'data'), PITTER_TEST_HIDDEN: '1' },
  })
  app.context().on('dialog', () => {})
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  const files: Record<string, string> = {
    'docs/a.html': `<!doctype html><title>Document</title><link rel=stylesheet href=s.css><link rel=preconnect href="${out}">
      <body style="margin:0"><a id=out href="${out}/leak?x=1" style="position:absolute;left:0;top:0;width:200px;height:60px">Out</a>
      <a id=in href="b.html" style="position:absolute;left:0;top:80px;width:200px;height:60px">In</a>
      <img id=far src="../art/i.svg" style="position:absolute;top:160px"><img src="${out}/pixel">
      <iframe src="${out}/frame"></iframe><script src="local.js"></script><script src="${out}/remote.js"></script>`,
    'docs/s.css': 'body{background:rgb(1,2,3)}',
    'docs/local.js': 'window.ran=true',
    'docs/b.html': '<title>Second</title>',
    'docs/p.pdf': PDF,
    'art/i.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>',
  }
  await app.evaluate((_e, all) => {
    const { docs } = globalThis.pitterBrowser as unknown as { docs: { read: unknown } }
    docs.read = async (
      _doc: unknown,
      a: { path: string; entry: string; roots: string[]; offset: number; length: number },
    ) => {
      const roots = [a.entry.split('/').slice(0, -1).join('/'), ...a.roots]
      if (!roots.some((r) => a.path.startsWith(`${r}/`))) return 'denied'
      const text = all[a.path]
      if (text === undefined) return 'missing'
      const bytes = Buffer.from(text)
      return { bytes: bytes.subarray(a.offset, a.offset + a.length), size: bytes.length, version: '1' }
    }
  }, files)
})
afterAll(async () => {
  await app?.close()
  outside?.closeAllConnections()
  outside?.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

const pages = () => app.evaluate(() => globalThis.pitterBrowser.snapshot().pages)
const page = async (id: string) => (await pages()).find((p) => p.id === id)
async function open(path: string): Promise<string> {
  const id = await app.evaluate(
    (_e, p) => globalThis.pitterBrowser.openDoc({ hostId: 'h', worktreeId: 'w', path: p }).id,
    path,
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
const click = (title: string, y: number) =>
  app.evaluate(
    ({ webContents }, a) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === a.title)!
      for (const type of ['mouseDown', 'mouseUp'] as const)
        wc.sendInputEvent({ type, x: 40, y: a.y, button: 'left', clickCount: 1 })
    },
    { title, y },
  )

test('reads the document and files next to it, and cannot even connect to the outside', async () => {
  const id = await open('docs/a.html')
  expect(await page(id)).toMatchObject({ title: 'Document', doc: { path: 'docs/a.html' } })
  expect(await run('Document', '[window.ran, getComputedStyle(document.body).backgroundColor]')).toEqual([
    true,
    'rgb(1, 2, 3)',
  ])
  const tries = await run<string[]>(
    'Document',
    `(async () => {
      const no = (p) => p.then(() => 'sent', () => 'blocked')
      const out = ${JSON.stringify(out)}
      const got = [await no(fetch(out + '/fetch', { mode: 'no-cors' }))]
      got.push(await new Promise((r) => {
        try {
          const s = new WebSocket(out.replace('http', 'ws'))
          s.onopen = () => r('sent')
          s.onerror = () => r('blocked')
        } catch { r('blocked') }
      }))
      navigator.sendBeacon?.(out + '/beacon', 'x')
      const f = document.createElement('form')
      f.action = out + '/form'
      document.body.append(f)
      f.submit()
      location.href = out + '/go?secret'
      window.open(out + '/pop')
      return got
    })()`,
  )
  expect(tries).toEqual(['blocked', 'blocked'])
  expect(
    await run(
      'Document',
      `Promise.all(['camera', 'geolocation'].map((name) => navigator.permissions.query({ name }).then((s) => s.state)))`,
    ),
  ).toEqual(['denied', 'denied'])
  // The session blocks it even without the rules attached to the document.
  expect(
    await app.evaluate(
      ({ session }, u) =>
        session
          .fromPartition('pitter-docs')
          .fetch(u)
          .then(
            () => 'sent',
            () => 'blocked',
          ),
      `${out}/session`,
    ),
  ).toBe('blocked')
  await new Promise((r) => setTimeout(r, 500))
  expect(hits).toEqual([])
  expect((await page(id))?.doc?.path).toBe('docs/a.html')
})

test('blocks and reports files outside the folder, and reads them once allowed', async () => {
  const width = () => run<number>('Document', 'far.naturalWidth')
  expect(await width()).toBe(0)
  const strip = win.locator('.browser-strip', { hasText: 'art/i.svg' })
  await strip.getByRole('button').click()
  await expect.poll(width).toBe(20)
  await expect.poll(() => strip.count()).toBe(0)
})

test('shows the address of a clicked web link, asks, and opens it in a normal tab', async () => {
  const count = (await pages()).length
  await click('Document', 30)
  const ask = win.locator('.browser-ask')
  await expect.poll(() => ask.textContent()).toContain(`${out}/leak?x=1`)
  expect(hits).toEqual([])
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect.poll(() => ask.count()).toBe(0)
  expect((await pages()).length).toBe(count)
  await click('Document', 30)
  await ask.getByRole('button', { name: 'Open' }).click()
  await expect
    .poll(async () => (await pages()).find((p) => p.title === 'Outside')?.url, { timeout: 5000 })
    .toBe(`${out}/leak?x=1`)
  expect((await pages()).find((p) => p.title === 'Outside')).not.toHaveProperty('doc')
  const left = (await pages()).find((p) => p.doc)!
  await win.locator(`[data-tab="browser-${left.id}"] [role=tab]`).click()
  await click('Document', 110)
  await expect.poll(async () => (await page(left.id))?.doc?.path).toBe('docs/b.html')
  // What the previous document could not read does not remain.
  expect((await page(left.id))?.doc).not.toHaveProperty('problem')
  expect(await win.getByRole('combobox', { name: 'Address' }).inputValue()).toBe('docs/b.html')
})

test('shows PDFs and images too', async () => {
  const seen = async (path: string) => {
    const id = await open(path)
    return [(await page(id))?.error, (await page(id))?.title]
  }
  expect(await seen('art/i.svg')).toEqual([undefined, 'i.svg'])
  expect(await seen('docs/p.pdf')).toEqual([undefined, 'p.pdf'])
  // The PDF viewer paints the document in an inner frame.
  await expect
    .poll(
      () =>
        app.evaluate(
          ({ webContents }) =>
            webContents.getAllWebContents().find((w) => w.getURL().endsWith('p.pdf'))!.mainFrame.framesInSubtree.length,
        ),
      { timeout: 5000 },
    )
    .toBe(3)
  if (process.env.PITTER_SHOTS) {
    await new Promise((r) => setTimeout(r, 1500))
    const { writeFileSync } = await import('node:fs')
    const png = await app.evaluate(async ({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('p.pdf'))!
      return (await wc.capturePage()).toPNG().toString('base64')
    })
    writeFileSync(join(process.env.PITTER_SHOTS, 'doc-pdf.png'), Buffer.from(png, 'base64'))
  }
})
