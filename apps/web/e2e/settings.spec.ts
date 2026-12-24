import { expect, test } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// 실제 서버 + 적합성 시험 기기의 orca. 사용량은 읽기만 한다(값은 계정마다 달라 검사하지 않는다).
test.skip(!process.env.PITTER_E2E_HOST, 'PITTER_E2E_HOST가 없으면 건너뛴다')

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
