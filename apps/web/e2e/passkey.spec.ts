import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, test } from '@playwright/test'
import { E2E_TOKEN } from './real-env.js'

// The Face ID and fingerprint flow with a real Pitter server and Chromium's virtual authenticator (remote parity design section 7).
test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })
const PIN = '482913'
let dir: string
let server: ChildProcess
let local: string
let phone: string

test.beforeAll(async () => {
  test.setTimeout(120_000)
  dir = mkdtempSync(join(tmpdir(), 'krill-passkey-e2e-'))
  const web = join(dir, 'web')
  execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', web], { stdio: 'ignore' })
  server = spawn('../../node_modules/.bin/tsx', ['e2e/fake-server.ts', join(dir, 'data'), web], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const [line] = (await once(createInterface(server.stdout!), 'line')) as [string]
  const at = JSON.parse(line) as { local: string; port: number }
  local = at.local
  phone = `http://localhost:${at.port}`
})
test.afterAll(async () => {
  if (server?.exitCode === null) {
    server.kill('SIGTERM')
    await once(server, 'exit')
  }
  rmSync(dir, { recursive: true, force: true })
})

const mac = (path: string, method: string, body?: object) =>
  fetch(`${local}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

test('unlocks with a PIN to register, then unlocks with Face ID or a fingerprint after locking again', async ({
  page,
  context,
}) => {
  expect((await mac('/admin-lock/pin', 'PUT', { pin: PIN })).status).toBe(200)
  const { code } = (await (await mac('/remote/code', 'POST')).json()) as { code: string }
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.goto(`${phone}/?lang=en`)
  const paired = await page.evaluate(
    (code) =>
      fetch('/api/v1/pair', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, name: 'phone' }),
      }).then((r) => r.status),
    code,
  )
  expect(paired).toBe(200)

  const manage = async () => {
    await page.goto(`${phone}/?lang=en`)
    await page.getByRole('button', { name: 'Settings', exact: true }).tap()
    await page.getByRole('button', { name: 'Phone access' }).tap()
    await page.getByRole('button', { name: 'Unlock to manage' }).tap()
  }
  await manage()
  await page.getByLabel('PIN', { exact: true }).fill(PIN)
  await page.getByRole('button', { name: 'Unlock', exact: true }).tap()
  await page.getByRole('button', { name: 'Use Face ID or fingerprint next time' }).tap()
  await expect(page.getByRole('button', { name: 'Add phone' })).toBeVisible()

  // Clears the unlock token, as if the app were opened afresh.
  await page.evaluate(() => sessionStorage.clear())
  await manage()
  await page.getByRole('button', { name: 'Unlock with Face ID or fingerprint' }).tap()
  await expect(page.getByRole('button', { name: 'Add phone' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
