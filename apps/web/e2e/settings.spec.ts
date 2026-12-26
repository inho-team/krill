import { expect, test } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Usage is only read (values differ per account, so they are not checked).
test.skip(!process.env.PITTER_E2E_HOST, 'Skipped without PITTER_E2E_HOST')

test('status bar shows usage chips and Connected AI groups the connected device', async ({ page }) => {
  await page.goto(E2E_URL)
  const chip = page.getByRole('button', { name: /^(Claude Code|Codex|Gemini CLI) · / }).first()
  await expect(chip).toBeVisible({ timeout: 30_000 })
  await chip.click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog.getByRole('button', { name: 'Connected AI' })).toHaveAttribute('aria-current', 'page')
  const region = dialog.getByRole('region').first()
  await expect(region.getByText(/Claude Code|Codex|Gemini CLI/).first()).toBeVisible()
  await expect(region).not.toContainText('@')
  await dialog.getByRole('button', { name: 'Daemons · remote' }).click()
  await expect(dialog.getByText(/Running|Connected · \d+ms/).first()).toBeVisible()
})

test('settings survive a reload', async ({ page }) => {
  await page.goto(E2E_URL)
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/light/, { timeout: 15_000 })
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Dark' }).click()
  await expect(page.locator('html')).not.toHaveClass(/light/)
})
