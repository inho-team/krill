import { expect, test, type Page } from '@playwright/test'

const row = (page: Page, name: string) => page.locator('.ch-row').filter({ hasText: name }).first()
const shot = async (page: Page, name: string) => {
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}.png` })
}

test('picking a channel replaces the channel tab and cmd-click opens a new one', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const tabs = page.locator('.workspace-tabs').getByRole('tab')
  await expect(tabs).toHaveCount(1)
  const first = await tabs.first().innerText()
  await row(page, '하린').click()
  await expect(tabs).toHaveCount(1)
  await expect(tabs.first()).toContainText('하린')
  await row(page, '서하').click({ modifiers: ['ControlOrMeta'] })
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await tabs.first().click()
  await expect(row(page, '하린')).toHaveAttribute('aria-current', 'true')
  expect(first).toContain('#')
})

test('channels work side by side and the split survives a reload', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&restore=1')
  const composers = page.locator('.room-compose textarea')
  await expect(composers).toHaveCount(1)
  // The mock makes new channel ids on every load, so use direct messages.
  await row(page, '서하').click()
  await row(page, '하린').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in split right' }).click()
  await expect(composers).toHaveCount(2)
  await expect(composers.first()).toBeVisible()
  await expect(composers.nth(1)).toBeVisible()
  await expect(page.locator('.workspace-tabs')).toHaveCount(2)
  await composers.first().fill('left draft')
  await composers.nth(1).fill('right draft')
  await expect(composers.first()).toHaveValue('left draft')
  const [a, b] = [await composers.first().boundingBox(), await composers.nth(1).boundingBox()]
  expect(a!.x + a!.width).toBeLessThan(b!.x)
  await shot(page, 'room-split')
  await page.reload()
  await expect(page.locator('.workspace-tabs')).toHaveCount(2)
  await expect(composers).toHaveCount(2)
})

test('dropping a channel from the left list on an edge opens it in a split', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await expect(page.locator('.room-compose')).toBeVisible()
  const from = (await row(page, '하린').boundingBox())!
  const to = (await page.locator('.tab-area').boundingBox())!
  await page.mouse.move(from.x + 40, from.y + 12)
  await page.mouse.down()
  await page.mouse.move(from.x + 80, from.y + 20, { steps: 4 })
  await page.mouse.move(to.x + to.width * 0.9, to.y + to.height / 2, { steps: 8 })
  await expect(page.locator('.tab-area-drop [data-zone=right]')).toBeVisible()
  await shot(page, 'room-drop')
  await page.mouse.up()
  await expect(page.locator('.workspace-tabs')).toHaveCount(2)
  await expect(page.locator('.tab-area-drop')).toHaveCount(0)
  await expect(page.getByRole('tab').nth(1)).toContainText('하린')
})

test('a hidden channel keeps its scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 520 })
  await page.goto('/?mock=1&lang=en')
  const input = page.locator('.room-compose textarea')
  for (let i = 0; i < 6; i++) {
    await input.fill(`${i} message\nsecond line\nthird line`)
    await input.press('Enter')
    await expect(input).toHaveValue('')
  }
  const log = page.locator('.room-log')
  await expect.poll(() => log.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(200)
  await log.evaluate((el) => (el.scrollTop = 60))
  await page.waitForTimeout(100)
  await row(page, '하린').click({ modifiers: ['ControlOrMeta'] })
  await expect(log.first()).toBeHidden()
  await page.getByRole('tab').first().click()
  await expect.poll(() => log.first().evaluate((el) => el.scrollTop)).toBe(60)
})
