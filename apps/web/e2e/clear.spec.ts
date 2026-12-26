import { expect, test } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// Checks that /clear finishes at once in a real agent chat and that a visual made afterwards appears.
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'Skipped without PITTER_E2E_AGENT=1')
test.setTimeout(240_000)

test('/clear empties the chat and the next visual appears', async ({ page }) => {
  const box = page.getByRole('textbox', { name: /anything/ })
  const send = page.getByRole('button', { name: 'Send' })
  const say = async (text: string) => {
    await box.fill(text)
    await box.press('Enter')
  }
  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  try {
    await say('Reply with exactly the word: PONG')
    await expect(page.locator('.md', { hasText: 'PONG' })).toBeVisible({ timeout: 60_000 })
    await expect(send).toBeVisible({ timeout: 30_000 })

    await say('/clear')
    await expect(page.getByText('Context cleared')).toBeVisible({ timeout: 20_000 })
    await expect(send).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)

    await say('Show Seoul 31ms and Tokyo 82ms as a chart')
    const visual = page.locator('[data-item="visual"]')
    await expect(visual).toBeVisible({ timeout: 120_000 })
    await expect(visual.frameLocator('iframe').locator('body')).toContainText('Tokyo')
    await expect(send).toBeVisible({ timeout: 60_000 })
  } finally {
    const tab = page.locator('[data-tab]').filter({ has: page.getByRole('tab') })
    await tab
      .first()
      .click({ button: 'right', timeout: 3_000 })
      .catch(() => undefined)
    await page
      .getByRole('menuitem', { name: 'Close session' })
      .click({ timeout: 3_000 })
      .catch(() => undefined)
  }
})
