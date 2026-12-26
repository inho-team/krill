import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

declare global {
  var placedContents: (url: string) => Electron.WebContents | undefined
}

// Saves and fills logins. Uses only fake passwords of a made-up site and never calls the keychain or fingerprint.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let dir: string
let server: Server
let url: string

const LOGIN = `<!doctype html><title>Sign in</title><body style="margin:0">
  <form method=post action=/in style="padding:40px"><input id=user name=user style="display:block;width:240px;height:30px">
  <input id=pw name=pw type=password style="display:block;width:240px;height:30px;margin-top:20px"><button id=go>Sign in</button></form>`
beforeAll(async () => {
  server = createServer((q, r) => {
    let body = ''
    q.on('data', (d) => (body += String(d)))
    q.on('end', () => {
      r.setHeader('content-type', 'text/html; charset=utf-8')
      if (q.url === '/in') r.end(body.includes('pw=bad') ? LOGIN : '<!doctype html><title>Signed in</title>')
      else r.end(LOGIN)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  dir = mkdtempSync(join(tmpdir(), 'krill-browser-passwords-'))
  app = await electron.launch({
    args: [main, '--lang=en'],
    env: { ...process.env, PITTER_USER_DATA: dir, PITTER_TEST_HIDDEN: '1', PITTER_TEST_CIPHER: '1' },
  })
  // Look only at what is placed in the window. Going through all webContents can cut in while the app builds the list and crash it.
  await app.evaluate(({ BrowserWindow }) => {
    globalThis.placedContents = (url) =>
      BrowserWindow.getAllWindows()
        .flatMap((w) => w.contentView.children.map((v) => (v as Electron.WebContentsView).webContents))
        .find((w) => w?.getURL().startsWith(url))
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
}, 60_000)
afterAll(async () => {
  await app?.close()
  server?.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

const page = (id: string) =>
  app.evaluate((_e, i) => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === i), id)
async function open(address: string) {
  const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, address)
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await expect.poll(async () => (await page(id))?.loading, { timeout: 10_000 }).toBe(false)
  return id
}
const inPage = <T>(code: string): Promise<T> =>
  app.evaluate(async (_e, a) => (await globalThis.placedContents(a.url)!.executeJavaScript(a.code, true)) as T, {
    url,
    code,
  })
/** The same input as the user clicking and typing. */
const send = (events: Electron.MouseInputEvent[] | Electron.KeyboardInputEvent[]) =>
  app.evaluate(
    async (_e, a) => {
      const wc = globalThis.placedContents(a.url)!
      wc.focus()
      for (const e of a.events) wc.sendInputEvent(e)
    },
    { url, events },
  )
const click = async (id: string) => {
  const [x, y] = await inPage<[number, number]>(
    `(()=>{const r=document.querySelector('#${id}').getBoundingClientRect();return [Math.round(r.x+20),Math.round(r.y+10)]})()`,
  )
  await send([
    { type: 'mouseDown', x, y, button: 'left', clickCount: 1 },
    { type: 'mouseUp', x, y, button: 'left', clickCount: 1 },
  ])
  await expect.poll(() => inPage(`document.activeElement?.id`)).toBe(id === 'go' ? expect.anything() : id)
}
const type = (text: string) => send([...text].map((c) => ({ type: 'char' as const, keyCode: c })))
/** The list placed in the window. */
const list = () =>
  app.evaluate(async ({ BrowserWindow }) => {
    const wc = globalThis.placedContents('data:text/html')
    if (!wc) return null
    const code = `[...document.querySelectorAll('h2,[role=option]')].map((e) => e.textContent)`
    const view = BrowserWindow.getAllWindows()
      .flatMap((w) => w.contentView.children)
      .find((v) => (v as Electron.WebContentsView).webContents === wc)!
    return { text: (await wc.executeJavaScript(code)) as string[], bounds: view.getBounds() }
  })
const inList = (event: Electron.MouseInputEvent | Electron.KeyboardInputEvent) =>
  app.evaluate((_e, e) => {
    globalThis.placedContents('data:text/html')!.sendInputEvent(e)
  }, event)
const signIn = async (user: string, pw: string) => {
  await click('user')
  await type(user)
  await click('pw')
  await type(pw)
  // Submit after the input has been delivered.
  await expect.poll(() => inPage(`document.querySelector('#pw').value`)).toBe(pw)
  const [x, y] = await inPage<[number, number]>(
    `(()=>{const r=document.querySelector('#go').getBoundingClientRect();return [Math.round(r.x+8),Math.round(r.y+8)]})()`,
  )
  await send([
    { type: 'mouseDown', x, y, button: 'left', clickCount: 1 },
    { type: 'mouseUp', x, y, button: 'left', clickCount: 1 },
  ])
}
const values = () => inPage(`[document.querySelector('#user').value, document.querySelector('#pw').value]`)

test('offers to save only logins that worked, and fills one chosen from the list', async () => {
  const id = await open(url)
  await signIn('kim', 'bad')
  await new Promise((r) => setTimeout(r, 3500))
  const save = win.getByRole('group', { name: /Save password for/ })
  expect(await save.count()).toBe(0)
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url })
  await expect.poll(async () => (await page(id))?.url).toBe(`${url}/`)
  await expect.poll(async () => (await page(id))?.loading).toBe(false)
  await signIn('kim', 'secret-1')
  await expect.poll(async () => (await page(id))?.title).toBe('Signed in')
  await save.waitFor({ timeout: 10_000 })
  expect(await save.getByRole('textbox', { name: 'Username' }).inputValue()).toBe('kim')
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: `${process.env.PITTER_SHOTS}/save.png` })
  await save.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => save.count()).toBe(0)
  const file = readFileSync(join(dir, 'browser-passwords'))
  // In the test cipher 'kim' becomes '137' and can match a time or id by chance. Search for the value with its quotes.
  expect(file.includes('"secret-1"') || file.includes('"kim"')).toBe(false)

  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url })
  await expect.poll(async () => (await page(id))?.title).toBe('Sign in')
  await click('user')
  await expect.poll(async () => (await list())?.text).toEqual(['Saved logins', 'kim'])
  // The list is right below the field and is not visible to the page.
  const { bounds } = (await list())!
  if (process.env.PITTER_SHOTS) {
    const png = await app.evaluate(async () =>
      (await globalThis.placedContents('data:text/html')!.capturePage()).toPNG().toString('base64'),
    )
    writeFileSync(`${process.env.PITTER_SHOTS}/list.png`, Buffer.from(png, 'base64'))
  }
  expect(bounds.width).toBeGreaterThan(100)
  expect(await inPage(`document.body.textContent.includes('kim')`)).toBe(false)
  // A list that just appeared does not take clicks.
  const at = { x: 40, y: 45, button: 'left', clickCount: 1 } as const
  await inList({ type: 'keyDown', keyCode: 'Escape' })
  await expect.poll(list).toBeNull()
  await click('pw')
  await expect.poll(async () => (await list())?.text.length).toBe(2)
  await inList({ type: 'mouseDown', ...at })
  await new Promise((r) => setTimeout(r, 600))
  expect(await values()).toEqual(['', ''])
  await inList({ type: 'mouseDown', ...at })
  await expect.poll(values).toEqual(['kim', 'secret-1'])
  expect(await list()).toBeNull()
}, 60_000)

test('enters with the arrows, chooses with Enter, and closes with Esc or a click elsewhere', async () => {
  const id = await open(`${url}/?keys`)
  await app.evaluate((_e, a) => {
    for (const p of globalThis.pitterBrowser.snapshot().pages) if (p.id !== a) globalThis.pitterBrowser.closePage(p.id)
  }, id)
  await click('user')
  await expect.poll(async () => (await list())?.text.length).toBe(2)
  await send([{ type: 'keyDown', keyCode: 'Escape' }])
  await expect.poll(list).toBeNull()
  await click('pw')
  await expect.poll(async () => (await list())?.text.length).toBe(2)
  await inPage(`document.activeElement.blur()`)
  await expect.poll(list).toBeNull()
  await click('user')
  await expect.poll(async () => (await list())?.text.length).toBe(2)
  await send([{ type: 'keyDown', keyCode: 'Down' }])
  await new Promise((r) => setTimeout(r, 300))
  expect(await list()).not.toBeNull()
  await inList({ type: 'keyDown', keyCode: 'Return' })
  await expect.poll(values).toEqual(['kim', 'secret-1'])
  await expect.poll(list).toBeNull()
}, 60_000)

test('views, edits, imports from a file and deletes saved passwords', async () => {
  await win.locator('[data-active-pane]').getByRole('button', { name: 'Browser menu' }).click()
  await win.getByRole('menuitem', { name: 'Saved passwords…' }).click()
  const box = win.getByRole('dialog', { name: 'Saved passwords' })
  await box.getByRole('button', { name: /^Open 127\.0\.0\.1.* kim$/ }).click()
  expect(await box.getByLabel('Password', { exact: true }).inputValue()).toBe('secret-1')
  await box.getByLabel('Note').fill('test')
  await box.getByRole('button', { name: 'Save', exact: true }).click()
  await box.getByText('Saved.').waitFor()
  await box.getByLabel('Import CSV file…').setInputFiles({
    name: 'p.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`url,username,password\nhttps://a.example/x,lee,p1\n${url},kim,other\n`),
  })
  await box.getByText('Imported 1 passwords. 1 had a different password; the saved one was kept.').waitFor()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: `${process.env.PITTER_SHOTS}/vault.png` })
  await box.getByRole('button', { name: 'Open a.example lee' }).click()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: `${process.env.PITTER_SHOTS}/login.png` })
  await box.getByRole('button', { name: 'Delete', exact: true }).click()
  await box.getByRole('button', { name: 'Really delete' }).click()
  await box.getByText('Deleted.').waitFor()
  expect(await box.getByRole('button', { name: /^Open / }).count()).toBe(1)
  await win.keyboard.press('Escape')
}, 60_000)
