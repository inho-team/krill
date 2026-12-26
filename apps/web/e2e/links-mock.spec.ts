import { test, expect } from '@playwright/test'
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.addInitScript(() => {
    window.open = (url) => {
      document.body.dataset.opened = String(url)
      return null
    }
  })
})
test('opens a link on the right and leaves only the browser', async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(window, {
      pitter: {
        browser: { place() {}, capture: async () => '' },
        platform: 'darwin',
        sessionToken: '',
        appVersion: 'test',
      },
    }),
  )
  await page.goto('/?mock=1&lang=ko&chat=markdown')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
  const link = page.locator('.md a[href="https://example.com/report"]').first()
  await link.click()
  await page.getByRole('button', { name: '오른쪽에 나란히 열기' }).click()
  await expect(page.locator('.tab-area[data-split]')).toBeVisible()
  await expect(link).toBeVisible()
  await page.getByRole('button', { name: '브라우저만 보기' }).click()
  await expect(page.locator('.tab-area[data-split]')).toHaveCount(0)
  await expect(link).toBeHidden()
})
test('on the web, closes the chat link menu and opens directly with the modifier key', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&chat=markdown')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
  const link = page.locator('.md a[href="https://example.com/report"]').first()
  await link.press('Enter')
  const menu = page.getByRole('dialog', { name: 'https://example.com/report' })
  // Only copying the address and opening in the browser are offered. The web has no item to open in a Pitter tab.
  await expect(menu.getByRole('button')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(link).toBeFocused()
  await link.click({ modifiers: ['ControlOrMeta'] })
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'https://example.com/report')
})
test('shows a menu for a plain URL in the terminal and opens it with the middle button', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko&linkSample=1')
  await page.locator('[data-kind="terminal"]').first().click()
  const row = page.locator('.xterm-rows > div:visible').filter({ hasText: 'example.com' }).first()
  await expect(row).toBeVisible()
  const { x, y } = await row.evaluate((el) => el.getBoundingClientRect().toJSON() as { x: number; y: number })
  await page.mouse.move(x + 35, y + 6)
  await expect(page.locator('.xterm-cursor-pointer').first()).toBeVisible()
  await page.mouse.click(x + 35, y + 6)
  await expect(page.getByRole('dialog', { name: 'https://example.com/report' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.mouse.click(x + 35, y + 6, { button: 'middle' })
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'https://example.com/report')
})
test('limits the browser wait time, turns it off and restores the default', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const open = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Browser and links', exact: true }).click()
  }
  await open()
  const d = page.getByRole('dialog', { name: 'Settings' })
  const enabled = d.getByLabel('Unload inactive browser tabs', { exact: true })
  const hours = d.getByLabel('Hours out of view (1–168)')
  await expect(enabled).toBeChecked()
  await expect(hours).toHaveValue('4')
  await hours.fill('250')
  await hours.press('Enter')
  await expect(hours).toHaveValue('168')
  await hours.fill('8')
  await hours.press('Enter')
  await enabled.uncheck()
  await expect(hours).toBeDisabled()
  await d.getByRole('button', { name: 'Close', exact: true }).click()
  await open()
  await expect(hours).toHaveValue('8')
  await expect(hours).toBeDisabled()
  await d.locator('section.prefs-group').filter({ hasText: 'Memory saver' }).getByRole('button').click()
  await expect(hours).toHaveValue('4')
  await expect(enabled).toBeChecked()
})

test('the chat link preview makes no request on a brief hover or when turned off', async ({ page }) => {
  await page.addInitScript(() =>
    window.addEventListener('pitter-mock-preview', () => {
      document.body.dataset.previewCount = String(Number(document.body.dataset.previewCount ?? 0) + 1)
    }),
  )
  await page.goto('/?mock=1&lang=ko&chat=markdown')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
  const link = page.locator('.md a[href="https://example.com/report"]').first()
  const card = page.getByRole('tooltip')
  await link.scrollIntoViewIfNeeded()
  await link.hover()
  await page.mouse.move(2, 2)
  await page.waitForTimeout(450)
  await expect(page.locator('body')).not.toHaveAttribute('data-preview-count')
  await link.hover()
  await expect(card).toContainText('지역별 결과 보고서')
  await expect(card).toContainText('example.com')
  await page.screenshot({ path: 'test-results/settings-ko-linkPreview.png' })
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  await page.mouse.move(2, 2)
  await page.keyboard.press('Tab')
  await link.focus()
  await expect(card).toContainText('지역별 결과 보고서')
  await expect(link).toBeFocused()
  await expect(page.locator('body')).toHaveAttribute('data-preview-count', '1')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '설정' })
  await settings.getByRole('button', { name: '채팅', exact: true }).click()
  await settings.getByLabel('채팅 링크 미리보기').uncheck()
  await page.keyboard.press('Escape')
  await link.hover()
  await page.waitForTimeout(450)
  await expect(card).toHaveCount(0)
  await expect(page.locator('body')).toHaveAttribute('data-preview-count', '1')
})
