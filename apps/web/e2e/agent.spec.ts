import { expect, test, type Page } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Creates agent sessions only in the test worktree and closes them at the end.
// Runs only on a device with signed-in agents (PITTER_E2E_AGENT=1).
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'Skipped without PITTER_E2E_AGENT=1')
test.describe.configure({ mode: 'serial' })

let page: Page
const answers = () => page.locator('[data-item="answer"]')
const composer = () => page.locator('[data-composer] textarea')

async function say(text: string) {
  await composer().fill(text)
  await composer().press('Enter')
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
})

test.afterAll(async () => {
  // Closes the session (from the context menu if its tab remains).
  const tab = page
    .locator('[data-tab]')
    .filter({ has: page.getByRole('tab') })
    .first()
  if (await tab.count()) {
    await tab.click({ button: 'right' }).catch(() => undefined)
    await page
      .getByRole('menuitem', { name: 'Close session' })
      .click({ timeout: 3_000 })
      .catch(() => undefined)
  }
  await page.close()
})

test('starts claude and shows answer', async () => {
  test.setTimeout(300_000)
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  await expect(composer()).toBeVisible()
  await say('Reply with exactly the word PONG and nothing else.')
  await expect(answers().filter({ hasText: 'PONG' }).first()).toBeVisible({ timeout: 240_000 })
})

test('follow-up appears', async () => {
  test.setTimeout(300_000)
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 120_000 })
  await say('Now reply with exactly the word PING and nothing else.')
  await expect(answers().filter({ hasText: 'PING' }).first()).toBeVisible({ timeout: 240_000 })
})

test('stop button stops', async () => {
  test.setTimeout(300_000)
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 120_000 })
  await say('Count slowly from 1 to 300, one number per line, with a short sentence after each number.')
  const stop = page.getByRole('button', { name: 'Stop Claude Code' })
  await expect(stop).toBeVisible({ timeout: 120_000 })
  await stop.click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 120_000 })
})

test('agents panel lists the session', async () => {
  await page.getByRole('button', { name: 'Channels', exact: true }).click()
  await expect(page.locator('[data-kind="agent"]')).toHaveCount(1, { timeout: 30_000 })
  await page.screenshot({ path: '/tmp/krill-b1b-agent-e2e.png' })
})

test('open in terminal opens a terminal tab', async () => {
  test.setTimeout(120_000)
  const agentTab = page.locator('[data-tab]').first()
  await agentTab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in terminal' }).click()
  await expect(page.locator('.xterm')).toHaveCount(1, { timeout: 30_000 })
  await expect(page.locator('[data-tab]')).toHaveCount(2)
  // Closes the terminal tab and returns to the agent tab (afterAll closes the session).
  await page
    .locator('[data-tab]')
    .nth(1)
    .getByRole('button', { name: /^Close/ })
    .click()
})
