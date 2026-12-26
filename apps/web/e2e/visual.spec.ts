import { expect, test, type Page } from '@playwright/test'
import { E2E_EXT_URL, E2E_PORT, E2E_SCRATCH, E2E_TOKEN, E2E_URL } from './real-env.js'

// Checks that a chart drawn by a real agent appears in the chat. Creates a session only in the test worktree and closes it at the end.
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'Skipped without PITTER_E2E_AGENT=1')
test.describe.configure({ mode: 'serial' })
test.setTimeout(420_000)

let page: Page
const figure = (p: Page) => p.locator('[data-item="visual"]')
const chart = (p: Page, n = 0) => figure(p).nth(n).frameLocator('iframe').locator('body')
const idle = () => expect(page.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 300_000 })

async function say(text: string) {
  const box = page.getByRole('textbox', { name: /anything/ })
  await box.fill(text)
  await box.press('Enter')
  await expect(page.getByRole('button', { name: /^Stop/ })).toBeVisible({ timeout: 30_000 })
  await idle()
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
})
test.afterAll(async () => {
  await page
    .locator('[data-tab]')
    .filter({ has: page.getByRole('tab') })
    .first()
    .click({ button: 'right' })
    .catch(() => undefined)
  await page
    .getByRole('menuitem', { name: 'Close session' })
    .click({ timeout: 3_000 })
    .catch(() => undefined)
  await page.close()
})

test('appears in place when simply asked for a chart', async () => {
  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  await say('The latency by region is Seoul 31ms, Tokyo 82ms and Singapore 64ms. Show it as a chart')
  await expect(figure(page).first()).toBeVisible()
  await expect(chart(page)).toContainText('Tokyo')
  expect(
    await figure(page)
      .first()
      .locator('iframe')
      .evaluate((f) => (f as HTMLElement).offsetHeight),
  ).toBeGreaterThan(80)
  expect(await page.getByText('::orca-visual').count()).toBe(0)
})

test('theme, enlarged view and refresh', async () => {
  const bg = () =>
    chart(page).evaluate((b) => getComputedStyle(b.ownerDocument.documentElement).getPropertyValue('--background'))
  const dark = await bg()
  await page.evaluate(() => document.documentElement.classList.add('light'))
  await expect.poll(bg).not.toBe(dark)
  await page.evaluate(() => document.documentElement.classList.remove('light'))
  await figure(page).first().getByRole('button', { name: 'Expand' }).click()
  await expect(page.getByRole('dialog').frameLocator('iframe').locator('body')).toContainText('Tokyo')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await say(
    'Edit the HTML file you just made directly and change "Tokyo" to "Osaka". Do not write a new visual line, and reply only with "Fixed".',
  )
  await figure(page).first().getByRole('button', { name: 'Reload' }).click()
  await expect(chart(page)).toContainText('Osaka')
})

test('a visual with a local image, and Markdown', async () => {
  await say(
    'Make a small PNG file with python3 in the visuals folder and show a new HTML visual that includes it with <img>. After the visual line, ' +
      'write a Markdown table (2 rows), a two-level list, a ```ts code block, and the sentence "**서울(본사)**은 빠르다" exactly as is.',
  )
  const img = figure(page).last().frameLocator('iframe').locator('img').first()
  await expect.poll(() => img.evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  const last = page.locator('.md').last()
  await expect(page.locator('.md table').last()).toBeVisible()
  await expect(page.locator('.md ul ul').last()).toBeVisible()
  await expect(page.locator('.md-code').last()).toBeVisible()
  await expect(page.locator('.md strong', { hasText: /^서울\(본사\)$/ }).last()).toBeVisible()
  await expect(last).toBeVisible()
})

test('the same chart appears on a phone and does not shift sideways', async ({ browser }) => {
  const auth = { authorization: `Bearer ${E2E_TOKEN}` }
  const made = await fetch(`http://127.0.0.1:${E2E_PORT}/api/v1/remote/code`, { method: 'POST', headers: auth })
  const { code } = (await made.json()) as { code: string }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const phone = await context.newPage()
  await phone.goto(`${E2E_EXT_URL}/pair?code=${code}`)
  await phone.getByLabel('Name of this phone').fill('E2E phone')
  await phone.getByRole('button', { name: 'Add this phone' }).click()
  await expect(phone.getByRole('heading', { name: 'Bots' })).toBeVisible({ timeout: 20_000 })
  await phone.goto(`${E2E_EXT_URL}/?lang=en`)
  await phone.getByRole('button', { name: 'Spaces' }).click()
  // The test worktree has only one session, and its row comes after the terminal.
  const wt = phone.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
  await wt.getByRole('button').last().click({ timeout: 20_000 })
  await expect(figure(phone).first()).toBeVisible({ timeout: 30_000 })
  await figure(phone).first().scrollIntoViewIfNeeded()
  await expect(chart(phone)).toContainText('Osaka')
  const over = await phone
    .getByRole('log')
    .evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)
  expect(over).toBe(0)
  await context.close()
})
