import { expect, test } from '@playwright/test'

// 가짜 API로 Git 패널 수치를 시안 4.4절과 맞춘다.
test('git panel matches mockup sizes', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: '├ docs/release-0.3.1-result' }).click()
  const tab = page.getByRole('tab', { name: /^Git/ })
  await expect(tab).toContainText('2 · ↑1')
  await tab.click()
  const panel = page.locator('[data-panel="git"]')
  await expect(panel.getByText('2 changes · 2 staged')).toBeVisible()
  const branch = (await panel.getByRole('button', { name: /Check out branch/ }).boundingBox())!
  expect(branch.height).toBe(28)
  const rows = panel.locator('[data-commit]')
  await expect(rows).toHaveCount(10)
  expect((await rows.first().boundingBox())!.height).toBe(32)
  await expect(panel.locator('[data-ref="head"]')).toHaveText('HEAD → release-0.3.1-result')
  await expect(panel.locator('[data-ref="unpushed"]')).toHaveText('Not pushed')
  await expect(panel.locator('[data-ref="tag"]')).toHaveText('⌂ v0.3.1')
  const mono = await panel
    .locator('[data-commit]')
    .first()
    .locator('.mono')
    .first()
    .evaluate((e) => getComputedStyle(e).fontFamily)
  expect(mono).toContain('JetBrains Mono')
})

test('phone changes screen opens from spaces', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /^Git ·/ }).click()
  await page.getByRole('button', { name: 'MacBook / docs/release-0.3.1-result' }).click()
  await expect(page.getByRole('heading', { name: 'Changes' })).toBeVisible()
  await expect(page.getByText('+88')).toBeVisible()
  expect((await page.locator('[data-commit]').first().boundingBox())!.height).toBe(36)
})
