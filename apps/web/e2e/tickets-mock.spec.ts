import { expect, test } from '@playwright/test'
import { pick } from './pick.js'

const box = async (loc: import('@playwright/test').Locator) => (await loc.boundingBox())!

// 가짜 API로 티켓(시안 4.0.5·4.7·5.5·5.10절)을 확인한다.
test('tickets panel matches mockup and badge counts open tickets', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await expect(page.getByRole('tab', { name: 'Tickets 7' })).toBeVisible()
  const heads = page.locator('[data-region=right] h3')
  await expect(heads).toHaveText(['In progress 3', 'To do 3', 'Review 1', 'Done 2'])
  const row = page.locator('[data-ticket="k40"]')
  await expect(row).toContainText('PIT-40')
  await expect(row).toContainText('서하')
  expect(Math.round((await box(page.getByRole('button', { name: 'New ticket' }))).width)).toBe(28)
})

test('kanban drag and drop moves a card and the panel follows', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Kanban board' }).click()
  const board = page.getByRole('dialog', { name: 'Ticket board' })
  const b = await box(board)
  expect(b.width).toBeLessThanOrEqual(1180)
  const review = board.getByRole('group', { name: 'Review' })
  await expect(review.locator('[data-ticket]')).toHaveCount(1)
  await board.locator('[data-ticket="k41"]').dragTo(review)
  await expect(review.locator('[data-ticket]')).toHaveCount(2)
  await expect(board.getByRole('group', { name: 'Review' }).locator('[data-ticket="k41"]')).toBeVisible()
  await board.getByRole('button', { name: 'Needs you', exact: true }).click()
  // 가짜 데이터에서 Needs you인 담당은 도윤(PIT-44)뿐이다.
  await expect(board.locator('[data-ticket]')).toHaveCount(1)
  await board.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('[data-region=right] h3')).toHaveText(['In progress 3', 'To do 2', 'Review 2', 'Done 2'])
})

test('create a ticket from the panel', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'New ticket' }).click()
  const dlg = page.getByRole('dialog', { name: 'New ticket' })
  await dlg.getByLabel('Title').fill('Write B6 docs')
  await dlg.getByRole('combobox', { name: 'Tag' }).fill('Wiki')
  await page.keyboard.press('Escape')
  await pick(dlg.getByRole('button', { name: /Assignee$/ }), /^지안/)
  await dlg.getByRole('button', { name: 'Create ticket' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('[data-ticket="k47"]')).toContainText('PIT-47')
  await expect(page.getByRole('tab', { name: 'Tickets 8' })).toBeVisible()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('tickets screen, sheet and board', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await page.getByRole('button', { name: 'Tickets' }).click()
    await expect(page.getByRole('heading', { name: 'Tickets' })).toBeVisible()
    await expect(page.getByText('In progress · 3')).toBeVisible()
    await page.getByRole('button', { name: 'Unassigned' }).click()
    await expect(page.locator('[data-ticket]')).toHaveCount(2)
    await page.locator('[data-ticket="k41"]').click()
    const sheet = page.getByRole('dialog', { name: 'PIT-41' })
    await sheet.getByRole('button', { name: 'Done' }).click()
    await sheet.getByRole('button', { name: 'Save' }).click()
    await expect(sheet).toBeHidden()
    await expect(page.getByText('Done · 1')).toBeVisible()

    await page.getByRole('button', { name: 'Kanban board' }).click()
    const board = page.getByRole('dialog', { name: 'Ticket board' })
    expect(Math.round((await box(board.getByRole('group', { name: 'To do' }))).width)).toBe(300)
    await board.locator('[data-ticket="k45"]').click()
    await expect(page.getByRole('dialog', { name: 'PIT-45' })).toBeVisible()
  })
})
