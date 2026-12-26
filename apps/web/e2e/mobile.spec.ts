import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { E2E_EXT_URL, E2E_PORT, E2E_SCRATCH, E2E_TOKEN, E2E_URL } from './real-env.js'

// Phone (390×844) e2e. Pairs through the real server's external port (fake tailscale) and uses only terminals in the test worktree.
test.skip(!process.env.PITTER_E2E_HOST, 'Skipped without PITTER_E2E_HOST')
test.describe.configure({ mode: 'serial' })

const windows = process.env.PITTER_E2E_WINDOWS === '1'
const sizeCmd = windows
  ? 'Clear-Host; "$($Host.UI.RawUI.WindowSize.Height) $($Host.UI.RawUI.WindowSize.Width)"'
  : 'clear; stty size'

let phoneCtx: BrowserContext
let phone: Page
let desktop: Page
let terminalId = ''

const screenText = (p: Page) => p.locator('.xterm-rows').last()
async function run(p: Page, cmd: string) {
  await p.locator('.xterm').last().click()
  await p.keyboard.type(cmd)
  await p.keyboard.press('Enter')
}
/** The column count from `stty size` (rows columns) printed on the screen. */
async function cols(p: Page): Promise<number> {
  await run(p, sizeCmd)
  await expect(screenText(p)).toContainText(/\d+ \d+/, { timeout: 15_000 })
  return Number((await screenText(p).innerText()).match(/(\d+) (\d+)/)![2])
}
const banner = () => desktop.locator('[data-phone-fit]')

test.beforeAll(async ({ browser }) => {
  phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  phone = await phoneCtx.newPage()
  desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } })
})

test.afterAll(async () => {
  await phoneCtx.close()
  await desktop.close()
})

test('phone pairs with code', async () => {
  const r = await fetch(`http://127.0.0.1:${E2E_PORT}/api/v1/remote/code`, {
    method: 'POST',
    headers: { authorization: `Bearer ${E2E_TOKEN}` },
  })
  const { code } = (await r.json()) as { code: string }
  await phone.goto(`${E2E_EXT_URL}/pair?code=${code}`)
  await phone.getByLabel('Name of this phone').fill('E2E phone')
  await phone.getByRole('button', { name: 'Add this phone' }).click()
  await expect(phone.getByRole('heading', { name: 'Bots' })).toBeVisible({ timeout: 20_000 })
  // Reopening with the cookie does not show the pairing screen.
  await phone.goto(`${E2E_EXT_URL}/?lang=en`)
  await expect(phone.getByRole('heading', { name: 'Bots' })).toBeVisible({ timeout: 20_000 })
  await phone.getByRole('button', { name: 'Spaces' }).click()
  await expect(phone.getByRole('heading', { name: 'Spaces' })).toBeVisible()
})

test('phone opens scratch terminal at phone size', async () => {
  const wt = phone.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.getByRole('button', { name: 'New tab' }).click()
  await phone.getByRole('menuitem', { name: /Terminal/ }).click()
  await expect(phone.locator('.xterm')).toHaveCount(1, { timeout: 15_000 })
  await expect(phone.getByText('Phone size · restores 1 min after you leave')).toBeVisible()
  terminalId = (await phone.locator('[data-terminal]').getAttribute('data-terminal'))!
  expect(await cols(phone)).toBeLessThan(70)
})

test('desktop restore button restores', async () => {
  await desktop.goto(E2E_URL)
  const term = desktop.locator(`[data-kind="terminal"][data-terminal-id="${terminalId}"]`)
  await expect(term).toBeVisible({ timeout: 20_000 })
  await term.click()
  await expect(banner()).toContainText(/Phone size \d+×\d+/, { timeout: 15_000 })
  await banner().getByRole('button', { name: 'Restore' }).click()
  await expect(banner()).toHaveCount(0, { timeout: 15_000 })
  await expect.poll(() => cols(desktop), { timeout: 20_000 }).toBeGreaterThan(70)
})

test('leaving restores after delay', async () => {
  // When the phone reattaches, the terminal takes the phone size.
  await phone.reload()
  await phone.getByRole('button', { name: 'Spaces' }).click()
  const row = phone.locator(`[data-terminal-id="${terminalId}"]`)
  await expect(row).toBeVisible({ timeout: 20_000 })
  await row.click()
  await expect(banner()).toHaveCount(1, { timeout: 15_000 })
  // After the phone leaves, the desktop size returns in 1 minute (2 seconds in tests).
  await phone.goto('about:blank')
  await expect(banner()).toHaveCount(0, { timeout: 20_000 })
  await expect.poll(() => cols(desktop), { timeout: 20_000 }).toBeGreaterThan(70)
})

test('phone agent tab answers', async () => {
  test.skip(process.env.PITTER_E2E_AGENT !== '1', 'Skipped without PITTER_E2E_AGENT=1')
  test.setTimeout(300_000)
  await phone.goto(`${E2E_EXT_URL}/?lang=en`)
  await phone.getByRole('button', { name: 'Spaces' }).click()
  const wt = phone.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.getByRole('button', { name: 'New tab' }).click()
  await phone.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  const composer = phone.getByRole('textbox', { name: /anything/ })
  await composer.fill('Reply with exactly the word PONG and nothing else.')
  await composer.press('Enter')
  await expect(phone.locator('[data-item="answer"]').filter({ hasText: 'PONG' }).first()).toBeVisible({
    timeout: 240_000,
  })
  // The session is closed from the desktop context menu (the phone has no close session).
  await desktop.goto(E2E_URL)
  await desktop.getByRole('button', { name: 'Channels', exact: true }).click()
  await desktop
    .getByText(/Reply with exactly/)
    .first()
    .click({ timeout: 20_000 })
    .catch(() => undefined)
  const tab = desktop.locator('[data-tab]').first()
  if (await tab.count()) {
    await tab.click({ button: 'right' })
    await desktop.getByRole('menuitem', { name: 'Close session' }).click({ timeout: 5_000 })
  }
})
