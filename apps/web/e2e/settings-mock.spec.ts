import { expect, test } from '@playwright/test'

// 가짜 API로 설정(시안 4.9절)·상태 표시줄 사용량(4.0.6절)·모바일 설정(5.13절)을 확인한다.
test('settings dialog sizes, light theme reaches open terminals', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  // xterm 테마 글자색은 .xterm-rows에 실린다(--text2).
  const rows = page.locator('.xterm-rows').first()
  await expect(rows).toBeVisible()
  await expect(rows).toHaveCSS('color', 'rgb(212, 212, 212)')

  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  const box = (await dialog.boundingBox())!
  expect(box.width).toBeLessThanOrEqual(1040)
  expect(box.height).toBeLessThanOrEqual(760)
  expect((await dialog.locator('nav').boundingBox())!.width).toBe(220)
  expect((await dialog.getByRole('button', { name: 'General' }).boundingBox())!.height).toBe(34)

  await dialog.getByRole('button', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await expect(page.locator('.kr').first()).toHaveCSS('background-color', 'rgb(250, 250, 248)')
  await expect(rows).toHaveCSS('color', 'rgb(42, 44, 49)')

  await dialog.getByRole('button', { name: 'Accent #8FB4FF' }).click()
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.querySelector('.kr')!).getPropertyValue('--accent').trim()),
    )
    .toBe('#8FB4FF')
  await dialog.getByRole('button', { name: 'Close' }).click()
})

test('status bar usage chips open Connected AI and the plug opens Daemons', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const chip = page.getByRole('button', { name: /^Claude Code · 5-hour limit 62%/ })
  await expect(chip).toHaveText('62%')
  expect((await chip.boundingBox())!.height).toBe(26)
  await expect(page.getByRole('button', { name: /^Codex/ })).toHaveText('28%')
  await chip.click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog.getByRole('heading', { level: 1 }).or(dialog.getByText('Connected AI').nth(1))).toBeVisible()
  await expect(dialog.getByRole('region', { name: 'MacBook' }).getByText('5-hour limit').first()).toBeVisible()
  await expect(dialog.getByRole('region', { name: 'Mac mini' }).getByText('Not connected')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.getByLabel(/remote devices connected/).click()
  await expect(
    page
      .getByRole('dialog', { name: 'Settings' })
      .getByText(/Connected · \d+ms|Connected/)
      .first(),
  ).toBeVisible()
})

test('phone settings is a full screen with usage and theme', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'MacBook' }).getByText('62%')).toBeVisible()
  await page.getByRole('button', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.getByRole('button', { name: 'System' }).click()
  await expect(page.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0)
})

test('screen viewing: turn off at once, turn on after a warning, phone shows state only', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByLabel(/remote devices connected/).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog.getByText('Screen viewing · on')).toBeVisible()
  await expect(dialog.getByText(/allow krill Screen: Accessibility/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Turn off' }).click()
  await expect(dialog.getByText('Screen viewing · off')).toBeVisible()
  await expect(dialog.getByText(/allow krill Screen/)).toHaveCount(0)
  await page.screenshot({ path: 'test-results/screen-switch-off.png' })
  await dialog.getByRole('button', { name: 'Turn on' }).click()
  await expect(dialog.getByText(/sitting in front of it/)).toBeVisible()
  await page.screenshot({ path: 'test-results/screen-switch-confirm.png' })
  await dialog.getByRole('button', { name: 'Turn on screen' }).click()
  await expect(dialog.getByText('Screen viewing · on')).toBeVisible()
  await expect(dialog.getByText(/allow krill Screen: Accessibility/)).toBeVisible()
  await page.screenshot({ path: 'test-results/screen-switch-on.png' })
})

test('phone settings shows the screen state without buttons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const region = page.getByRole('region', { name: 'Mac mini · Screen viewing' })
  await expect(region.getByText('Screen viewing · on')).toBeVisible()
  await expect(region.getByRole('button')).toHaveCount(0)
  await region.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/screen-switch-phone.png' })
})

test('system theme follows the OS into open terminals', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const rows = page.locator('.xterm-rows').first()
  await expect(rows).toHaveCSS('color', 'rgb(212, 212, 212)')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'System' }).click()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveClass(/light/)
  await expect(rows).toHaveCSS('color', 'rgb(42, 44, 49)')
})

test('설정 검색에서 터미널로 이동하고 변경한 글꼴을 열린 터미널에 적용한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.locator('[data-kind="terminal"]').first().click()
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.screenshot({ path: 'test-results/settings-general.png' })
  const search = dialog.getByRole('searchbox')
  await search.fill('cursor')
  await search.press('Enter')
  await dialog.getByLabel('터미널 글꼴').selectOption('jetbrains:14')
  await dialog.getByRole('button', { name: '세로선' }).click()
  await expect(page.locator('.xterm-rows').first()).toHaveCSS('font-size', '14px')
  await dialog.screenshot({ path: 'test-results/settings-terminal.png' })
  await dialog.getByRole('button', { name: '일반' }).click()
  await dialog.getByRole('button', { name: '터미널', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '세로선' })).toHaveAttribute('aria-pressed', 'true')
})
