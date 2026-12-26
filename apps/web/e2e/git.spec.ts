import { expect, test } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Creates and commits files only in the test worktree.
test.skip(!process.env.PITTER_E2E_HOST, 'Skipped without PITTER_E2E_HOST')

const windows = process.env.PITTER_E2E_WINDOWS === '1'
const name = `e2e-${Date.now().toString(36)}.txt`
const makeFile = windows
  ? `Set-Content -NoNewline -Path ${name} -Value "krill-e2e\`n"`
  : `printf 'krill-e2e\\n' > ${name}`

test('git panel stages, commits and files panel shows the file', async ({ page }) => {
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()

  // Creates a file in the test worktree through a terminal.
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Terminal/ }).click()
  await expect(page.locator('.xterm')).toHaveCount(1, { timeout: 15_000 })
  await page.locator('.xterm').last().click()
  await page.keyboard.type(makeFile)
  await page.keyboard.press('Enter')

  await page.getByRole('tab', { name: /^Git/ }).click()
  const panel = page.locator('[data-panel="git"]')
  const box = panel.getByRole('checkbox', { name })
  await expect(box).toBeVisible({ timeout: 20_000 })
  await expect(box).not.toBeChecked()
  await box.click()
  await expect(box).toBeChecked({ timeout: 15_000 })

  await panel.getByLabel('Commit message').fill(`e2e: add ${name}`)
  await panel.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect(panel.getByText('✓ Committed')).toBeVisible({ timeout: 15_000 })
  await expect(panel.locator('[data-commit]').first()).toContainText(`e2e: add ${name}`, { timeout: 15_000 })
  await expect(box).toHaveCount(0)

  // Opening a file in the Files tab shows its content.
  await page.getByRole('tab', { name: 'Files' }).click()
  await page.locator(`[data-file-row="${name}"]`).click()
  await expect(page.locator(`[data-file-view="${name}"]`)).toContainText('krill-e2e', { timeout: 15_000 })
})
