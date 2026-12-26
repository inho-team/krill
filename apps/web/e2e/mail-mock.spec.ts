import { expect, test } from '@playwright/test'
import { openView } from './open-view.js'

// The mail tab with the mock API: wide and narrow windows, light and dark skins.
const SKINS = [
  { skin: 'navy', theme: 'light' },
  { skin: 'navy', theme: 'dark' },
]

// 600 is the width of the tab itself, as in a split. A window that narrow shows the phone layout, which has no mail yet.
for (const width of [1440, 820, 600])
  for (const { skin, theme } of SKINS)
    test(`list and message at ${width}, ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: Math.max(width, 820), height: 900 })
      await page.goto(`/?mock=1&lang=en&skin=${skin}&theme=${theme}`)
      if (width < 820) await page.addStyleTag({ content: '.kr .mail-pane { max-width: 600px }' })
      await openView(page, 'Mail')
      const mail = page.getByRole('region', { name: 'Mail', exact: true })
      const rows = mail.getByRole('option')
      await expect(rows.first()).toContainText('Notes from the design review')
      // The long subject is cut off, and the time stays inside the row.
      const long = rows.nth(2)
      const [box, time] = [await long.boundingBox(), await long.locator('time').boundingBox()]
      expect(time!.x + time!.width).toBeLessThanOrEqual(box!.x + box!.width)
      const shot = (name: string) =>
        process.env.PITTER_E2E_SHOTS
          ? page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/mail-${name}-${width}-${theme}.png` })
          : undefined
      await shot('list')
      await rows.nth(1).click()
      const frame = mail.locator('iframe')
      await expect(page.frameLocator('iframe').getByText('Order 1042')).toBeVisible()
      // The wide table scrolls inside the frame and does not widen the screen.
      const [pane, inner] = [await mail.boundingBox(), await frame.boundingBox()]
      expect(inner!.x + inner!.width).toBeLessThanOrEqual(pane!.x + pane!.width + 1)
      expect(inner!.height).toBeGreaterThan(200)
      // Next to the list where both fit, in its place where they do not.
      expect(await mail.getByRole('listbox').isVisible()).toBe(width > 640)
      await shot('message')
      await mail.getByRole('button', { name: /Back to the list/ }).click()
      await expect(rows.first()).toBeVisible()
      await expect(mail.getByRole('listbox')).toBeFocused()
    })

test('scrolls through many messages and keeps few in the page', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await openView(page, 'Mail')
  const list = page.getByRole('listbox', { name: 'Messages' })
  await list.focus()
  for (const size of ['100', '150', '180']) {
    await page.keyboard.press('End')
    await expect(list.getByRole('option').first()).toHaveAttribute('aria-setsize', size)
  }
  await page.keyboard.press('End')
  await expect(list.locator('[aria-posinset="180"]')).toBeInViewport()
  expect(await list.getByRole('option').count()).toBeLessThan(40)
})

test('connects an account in the dialog', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await openView(page, '메일')
  await page.getByRole('button', { name: '계정 추가' }).click()
  const dialog = page.getByRole('dialog')
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/mail-dialog.png` })
  await dialog.getByLabel('메일 주소').fill('new@example.com')
  await dialog.getByLabel('앱 비밀번호').fill('sample')
  await dialog.getByLabel('표시 이름').fill('회사')
  await dialog.getByRole('button', { name: '확인하고 연결' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: '메일 계정' })).toContainText('회사')
})
