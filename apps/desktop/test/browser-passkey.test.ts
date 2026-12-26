import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

declare global {
  var placedContents: (url: string) => Electron.WebContents | undefined
}

// Pages waiting for a passkey. Uses only Chromium's virtual authenticator and generated keys instead of a real security key.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let dir: string
let server: Server
let url: string
let other: string

const PAGE = `<!doctype html><meta charset=utf-8><title>Passkey</title><body>
<script>
  window.ask = (o) => { window.got = undefined; navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), timeout: 60000, ...o } })
    .then((c) => { window.got = 'ok ' + c.id }, (e) => { window.got = e.name }) }
</script>`
beforeAll(async () => {
  server = createServer((q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8')
    r.end(
      q.url === '/outer'
        ? `${PAGE}<iframe id=f allow="publickey-credentials-get *" src="${other}/inner"></iframe>`
        : PAGE,
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  url = `http://localhost:${port}`
  other = `http://other.localhost:${port}`
  dir = mkdtempSync(join(tmpdir(), 'krill-browser-passkey-'))
  app = await electron.launch({
    args: [main, '--lang=en'],
    env: { ...process.env, PITTER_USER_DATA: dir, PITTER_TEST_HIDDEN: '1', PITTER_TEST_CIPHER: '1' },
  })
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
const inPage = <T>(at: string, code: string, inner = false): Promise<T> =>
  app.evaluate(
    async (_e, a) => {
      const wc = globalThis.placedContents(a.at)!
      const f = a.inner ? wc.mainFrame.frames[0]! : wc.mainFrame
      return (await f.executeJavaScript(a.code, true)) as T
    },
    { at, code, inner },
  )

test('shows a bar while waiting, and cancelling looks to the page like the user cancelled', async () => {
  const id = await open(`${url}/`)
  expect(await inPage(`${url}/`, 'PublicKeyCredential.isConditionalMediationAvailable()')).toBe(false)
  await inPage(`${url}/`, `ask({ rpId: 'localhost' })`)
  await win.getByText(/is waiting for a passkey/).waitFor()
  expect((await page(id))?.passkey?.from).toBe(url)
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: `${process.env.PITTER_SHOTS}/passkey.png` })
  await win.getByRole('button', { name: 'Cancel passkey' }).click()
  await expect.poll(() => inPage(`${url}/`, 'window.got')).toBe('NotAllowedError')
  await win.getByText(/is waiting for a passkey/).waitFor({ state: 'detached' })

  // Navigating away drops the requests of the previous document.
  await inPage(`${url}/`, `ask({ rpId: 'localhost' })`)
  await expect.poll(async () => !!(await page(id))?.passkey).toBe(true)
  await inPage(`${url}/`, `void setTimeout(() => (location.href = '/next'))`)
  await expect.poll(async () => (await page(id))?.passkey).toBeUndefined()
}, 40_000)

test('names the other site when its iframe asks, and clears it when the iframe is removed', async () => {
  const id = await open(`${url}/outer`)
  await inPage(`${url}/outer`, `ask({ rpId: 'other.localhost' })`, true)
  await expect.poll(async () => (await page(id))?.passkey?.from).toBe(other)
  await inPage(`${url}/outer`, `document.querySelector('#f').remove()`)
  await expect.poll(async () => (await page(id))?.passkey).toBeUndefined()
}, 40_000)

test('signs in with the chosen account when a security key has several', async () => {
  await open(`${url}/pick`)
  const keys = ['Alpha', 'Beta'].map((name, i) => ({
    credentialId: Buffer.from(`key-${i}`).toString('base64'),
    userHandle: Buffer.from(`user-${i}`).toString('base64'),
    userName: `user${i}@example.com`,
    userDisplayName: name,
    privateKey: generateKeyPairSync('ec', { namedCurve: 'P-256' })
      .privateKey.export({ type: 'pkcs8', format: 'der' })
      .toString('base64'),
  }))
  await app.evaluate(
    async (_e, a) => {
      const { debugger: dbg } = globalThis.placedContents(a.at)!
      if (!dbg.isAttached()) dbg.attach('1.3')
      await dbg.sendCommand('WebAuthn.enable', { enableUI: false })
      const { authenticatorId } = await dbg.sendCommand('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'usb',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
        },
      })
      for (const k of a.keys)
        await dbg.sendCommand('WebAuthn.addCredential', {
          authenticatorId,
          credential: { ...k, isResidentCredential: true, rpId: 'localhost', signCount: 0 },
        })
    },
    { at: `${url}/pick`, keys },
  )
  await inPage(`${url}/pick`, `ask({ rpId: 'localhost' })`)
  const bar = win.getByRole('group', { name: 'Choose a passkey for localhost' })
  await bar.waitFor()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: `${process.env.PITTER_SHOTS}/passkey-pick.png` })
  await bar.getByRole('button', { name: 'Beta' }).click()
  await expect.poll(() => inPage(`${url}/pick`, 'window.got')).toBe(`ok ${Buffer.from('key-1').toString('base64url')}`)
}, 40_000)
